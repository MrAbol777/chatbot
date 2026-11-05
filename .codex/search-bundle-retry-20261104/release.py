"""One locked, scoped production release. No migrations or provider generations."""
import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import time

os.umask(0o077)
ROOT = Path('/root/danoa')
PROJECT = ROOT / 'chatbot-main'
STAGE = Path(sys.argv[1]).resolve()
STAMP = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
BACKUP = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else ROOT / 'production-backups' / ('pre-searxng-' + STAMP)
REPORT = {'stamp': STAMP, 'status': 'preparing', 'migrations': [], 'provider': 'searxng'}
CHANGED = []
OLD_ENV = None
OLD_IMAGE = None
STOPPED = False
SWITCHED = False
SEARCH_CONFIGURED = False
SETTINGS_CHANGED = False
RESTORE = None
LEGACY_SETTINGS_RESTORED = False
PINNED_SEARCH = 'searxng/searxng@sha256:892ed5710603e38f9dc201e6a0b2f3f14dbdb8108edcadac30e55b165c979fb7'


def say(message):
    print('[search-release] ' + message, flush=True)


def command(args, *, text=None, timeout=180, logfile=None, cwd=PROJECT):
    if logfile:
        with open(logfile, 'ab') as log:
            result = subprocess.run(args, input=text.encode() if isinstance(text, str) else text,
                                    stdout=log, stderr=subprocess.STDOUT, cwd=cwd, timeout=timeout)
    else:
        result = subprocess.run(args, input=text.encode() if isinstance(text, str) else text,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd, timeout=timeout)
    if result.returncode:
        raise RuntimeError('Command failed: ' + args[0] + ' exit=' + str(result.returncode) +
                           (' private_log=' + str(logfile) if logfile else ''))
    return '' if logfile else result.stdout.decode(errors='replace').strip()


def compose(*args, **kwargs):
    return command(['docker', 'compose', '-p', 'chatbot-main', '-f', str(PROJECT / 'docker-compose.yml'),
                    '--env-file', str(PROJECT / '.env'), *args], **kwargs)


def digest(path):
    value = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def save():
    if BACKUP.exists():
        (BACKUP / 'release-report.json').write_text(json.dumps(REPORT, indent=2))


def disk():
    available = shutil.disk_usage('/').free
    if available < 2 * 1024**3:
        raise RuntimeError('Disk below 2 GiB; owner approval required')
    return available


def sql(query, container='chatbot-mysql', restore=False):
    password = 'MARIADB_ROOT_PASSWORD' if restore else 'MYSQL_ROOT_PASSWORD'
    database = 'restore_check' if restore else '"$MYSQL_DATABASE"'
    return command(['docker', 'exec', '-i', container, 'sh', '-c',
                    'export MYSQL_PWD="$' + password + '"; exec mariadb -uroot -N -B ' + database], text=query)


def dump(path):
    with path.open('wb') as target, gzip.GzipFile(fileobj=target, mode='wb', compresslevel=1) as compressed:
        process = subprocess.Popen(['docker', 'exec', 'chatbot-mysql', 'sh', '-c',
            'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb-dump -uroot --single-transaction '
            '--quick --routines --events --triggers --skip-lock-tables "$MYSQL_DATABASE"'],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        shutil.copyfileobj(process.stdout, compressed)
        if process.wait() != 0:
            raise RuntimeError('Database dump failed; partial backup retained')
    if path.stat().st_size < 1000:
        raise RuntimeError('Database dump unexpectedly small')
    command(['gzip', '-t', str(path)])


def set_search(provider, enabled):
    global SETTINGS_CHANGED
    if provider != 'searxng':
        raise RuntimeError('Gemini search fallback is forbidden for this release')
    SETTINGS_CHANGED = True
    sql("INSERT INTO app_settings (setting_key,setting_value,category,updated_at) VALUES "
        "('ai.web_search.provider','\"searxng\"','ai',CURRENT_TIMESTAMP),"
        "('ai.web_search.enabled','" + ('true' if enabled else 'false') + "','ai',CURRENT_TIMESTAMP) "
        "ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),updated_at=VALUES(updated_at);")


def restore_legacy_settings():
    # The original dump has no persisted ai.web_search.* rows. Remove only
    # the two overrides introduced by the failed release, not any other key.
    sql("DELETE FROM app_settings WHERE setting_key IN ('ai.web_search.provider','ai.web_search.enabled');")
    if sql("SELECT COUNT(*) FROM app_settings WHERE setting_key IN ('ai.web_search.provider','ai.web_search.enabled');") != '0':
        raise RuntimeError('Legacy setting restoration failed')


def verify_original_search_settings():
    original = ROOT / 'production-backups/pre-searxng-20261104T171304Z/mysql.preparation.sql.gz'
    quoted = r"'((?:\\.|[^'\\])*)'"
    pattern = re.compile(r'\(' + quoted + ',' + quoted + ',' + quoted + ',' + quoted + r'\)')
    rows = 0
    active, block = False, ''
    with gzip.open(original, 'rt', errors='replace') as source:
        for line in source:
            if line.startswith('INSERT INTO `app_settings`'):
                active, block = True, ''
            if not active:
                continue
            block += line
            if not line.rstrip().endswith(';'):
                continue
            for match in pattern.finditer(block):
                rows += 1
                if match.group(1).startswith('ai.web_search.'):
                    raise RuntimeError('Original persisted search settings require explicit restoration plan')
            active = False
    if rows < 10:
        raise RuntimeError('Cannot prove original search settings from backup')
    now = sql("SELECT setting_key,setting_value FROM app_settings WHERE setting_key LIKE 'ai.web_search.%';")
    expected = {'ai.web_search.enabled': 'false', 'ai.web_search.provider': '"searxng"'}
    for line in now.splitlines():
        key, value = line.split('\t', 1)
        if expected.get(key) != value:
            raise RuntimeError('Search settings changed outside this release; preserve owner changes')
    REPORT['original_search_settings_verified'] = {'persisted_keys': 0, 'enabled_default': True, 'engine': 'gemini_grounding'}


def legacy_service_smoke():
    result = json.loads(node((STAGE / 'service-smoke.js').read_text()))
    if result.get('status') != 'passed' or not result.get('groundingTool') or result.get('sources', 0) < 1:
        REPORT['legacy_smoke'] = result
        save()
        raise RuntimeError('Legacy live service smoke failed; details in private report')
    REPORT['legacy_smoke'] = result
    save()
    say('Legacy Gemini search restored and live stream verified: ' + json.dumps(result))


def copy_scoped(relative):
    source, target = STAGE / 'payload' / relative, PROJECT / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    if relative not in CHANGED:
        CHANGED.append(relative)
    shutil.copy2(source, target)


def wait_app():
    for _ in range(50):
        status = command(['docker', 'inspect', '-f', '{{.State.Health.Status}}', 'chatbot-app'])
        if status == 'healthy':
            command(['curl', '-fsS', '--max-time', '10', '-o', '/dev/null', 'http://127.0.0.1:3000/healthz'])
            return
        time.sleep(2)
    raise RuntimeError('App health failed')


def node(script, container='chatbot-app'):
    return command(['docker', 'exec', '-i', container, 'node', '-'], text=script, timeout=90)


def check_search():
    script = """
    (async()=>{ const started=Date.now(); const response=await fetch('http://searxng:8080/search?q=test&format=json', {signal:AbortSignal.timeout(6500)});
      const data=await response.json(); if(response.status!==200 || !Array.isArray(data.results) || !data.results.length) throw Error('NO_SEARCH_RESULTS');
      console.log(JSON.stringify({status:response.status,results:data.results.length,enginesFailed:(data.unresponsive_engines||[]).length,ms:Date.now()-started}));
    })().catch(()=>{console.error('SEARXNG_JSON_GATE_FAILED');process.exitCode=1;});
    """
    result = json.loads(node(script))
    ports = command(['docker', 'inspect', '-f', '{{json .HostConfig.PortBindings}}', 'chatbot-searxng'])
    if ports not in ('null', '{}'):
        raise RuntimeError('SearXNG unexpectedly publishes a host port')
    REPORT['searxng_gate'] = result
    say('SearXNG internal JSON: ' + json.dumps(result) + '; no published port')


def main():
    global OLD_ENV, OLD_IMAGE, STOPPED, SWITCHED, SEARCH_CONFIGURED, RESTORE, LEGACY_SETTINGS_RESTORED
    if PROJECT.resolve() != PROJECT or not (PROJECT / '.env').is_file():
        raise RuntimeError('Unexpected production directory')
    manifest = json.loads((STAGE / 'manifest.json').read_text())
    paths = [item['path'] for item in manifest['files']]
    for item in manifest['files']:
        path = Path(item['path'])
        if path.is_absolute() or '..' in path.parts or path.parts[0] not in ('backend', 'frontend', 'deploy', 'docs') and str(path) != 'docker-compose.yml':
            raise RuntimeError('Invalid release path')
        if any(part in ('data', '.env', '.release-stage', 'search-prototype', 'migrations') for part in path.parts) or 'SupportCenter' in str(path):
            raise RuntimeError('Forbidden release path')
        if digest(STAGE / 'payload' / path) != item['sha256']:
            raise RuntimeError('Payload hash mismatch')
    REPORT.update({'manifest': manifest, 'disk_free_before': disk()})
    compose('config', '--quiet')
    for container in ('chatbot-app', 'chatbot-mysql'):
        if command(['docker', 'inspect', '-f', '{{.State.Health.Status}}', container]) != 'healthy':
            raise RuntimeError('Baseline unhealthy: ' + container)
    REPORT['mysql_started_before'] = command(['docker', 'inspect', '-f', '{{.State.StartedAt}}', 'chatbot-mysql'])
    OLD_IMAGE = command(['docker', 'inspect', '-f', '{{.Image}}', 'chatbot-app'])
    REPORT['old_image'] = OLD_IMAGE
    REPORT['previous_tag'] = 'danoa-search-previous:' + STAMP
    command(['docker', 'tag', OLD_IMAGE, REPORT['previous_tag']])
    reuse = BACKUP.exists()
    if reuse:
        if BACKUP.parent != ROOT / 'production-backups' or time.time() - (BACKUP / 'source.tar.gz').stat().st_mtime > 3600:
            raise RuntimeError('Existing backup is not eligible for reuse')
        previous_report = json.loads((BACKUP / 'release-report.json').read_text())
        if previous_report.get('legacy_smoke'):
            REPORT['previous_legacy_smoke'] = previous_report['legacy_smoke']
        for name, expected in previous_report['preparation_sha256'].items():
            if digest(BACKUP / name) != expected:
                raise RuntimeError('Existing backup hash mismatch')
            command(['gzip', '-t', str(BACKUP / name)], timeout=120)
        REPORT['backup_reused'] = True
    else:
        BACKUP.mkdir(mode=0o700)
        (BACKUP / 'previous-files').mkdir()
    OLD_ENV = (PROJECT / '.env').read_bytes()
    if reuse:
        if OLD_ENV != (BACKUP / 'environment.before').read_bytes():
            raise RuntimeError('Environment changed since reusable backup')
    else:
        shutil.copy2(PROJECT / '.env', BACKUP / 'environment.before')
    for relative in paths:
        previous = PROJECT / relative
        if previous.exists() and not reuse:
            target = BACKUP / 'previous-files' / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(previous, target)
    REPORT['protected_support_hashes'] = {str(p.relative_to(PROJECT)): digest(p) for p in (PROJECT / 'frontend/src/support').glob('SupportCenter.*') if p.is_file()}
    if not reuse:
        command(['tar', '-C', str(ROOT), '-czf', str(BACKUP / 'source.tar.gz'), 'chatbot-main'], timeout=600)
        dump(BACKUP / 'mysql.preparation.sql.gz')
    command(['gzip', '-t', str(BACKUP / 'source.tar.gz')], timeout=120)
    REPORT['preparation_sha256'] = {name: digest(BACKUP / name) for name in ('source.tar.gz', 'mysql.preparation.sql.gz')}
    REPORT['status'] = 'backed_up_before_changes'
    save()
    say('Source + transactional MySQL backup verified: ' + str(BACKUP))
    verify_original_search_settings()
    restore_legacy_settings()
    LEGACY_SETTINGS_RESTORED = True
    say('Original search restored exactly: both newly introduced override rows removed.')
    legacy_service_smoke()
    disk()
    repos = json.loads(command(['docker', 'image', 'inspect', '-f', '{{json .RepoDigests}}', PINNED_SEARCH]))
    pinned = PINNED_SEARCH
    if pinned not in repos:
        raise RuntimeError('SearXNG digest unavailable')
    REPORT['searxng_image'] = pinned
    say('SearXNG pinned: ' + pinned)
    # Only these two env keys may change; all original other bytes are preserved.
    original = OLD_ENV.decode()
    remaining = ''.join(line for line in original.splitlines(keepends=True) if not re.match(r'^(?:SEARXNG_IMAGE|SEARXNG_SECRET)=', line))
    new_env = remaining + ('' if remaining.endswith('\n') else '\n') + 'SEARXNG_IMAGE=' + pinned + '\nSEARXNG_SECRET=' + secrets.token_hex(32) + '\n'
    (PROJECT / '.env').write_text(new_env)
    os.chmod(PROJECT / '.env', 0o600)
    for relative in ('docker-compose.yml', 'deploy/searxng/settings.yml'):
        copy_scoped(relative)
    SEARCH_CONFIGURED = True
    compose('--profile', 'search', 'config', '--quiet')
    compose('--profile', 'search', 'up', '-d', '--no-deps', 'searxng', logfile=STAGE / 'search-start.log')
    for _ in range(20):
        try:
            node("fetch('http://searxng:8080/',{signal:AbortSignal.timeout(2000)}).then(r=>{if(r.status!==200)process.exitCode=1}).catch(()=>process.exitCode=1)")
            break
        except RuntimeError:
            time.sleep(2)
    check_search()
    disk()
    candidate = STAGE / 'candidate'
    candidate.mkdir()
    excluded = shutil.ignore_patterns('node_modules', 'dist', '.git', '.env', '.env.*', 'data', 'uploads', 'storage', 'coverage', '*.log', 'admin.json', 'config.json', 'subscriptions.json', '.deploy-backups', '.codex-*')
    for name in ('backend', 'frontend', 'deploy', 'docs', 'scripts'):
        shutil.copytree(PROJECT / name, candidate / name, ignore=excluded)
    for name in ('Dockerfile', '.dockerignore', 'package.json', 'package-lock.json'):
        shutil.copy2(PROJECT / name, candidate / name)
    for relative in paths:
        destination = candidate / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(STAGE / 'payload' / relative, destination)
    for relative, expected in REPORT['protected_support_hashes'].items():
        if digest(candidate / relative) != expected:
            raise RuntimeError('Unrelated SupportCenter changed')
    tag = 'danoa-search-candidate:' + STAMP
    REPORT['candidate_tag'] = tag
    say('Building isolated candidate; npm ci must install the new lockfile.')
    command(['docker', 'build', '-t', tag, str(candidate)], timeout=1800, logfile=STAGE / 'build.log')
    disk()
    command(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'node', tag, '-e',
        "for(const n of ['@mozilla/readability','jsdom'])console.log(n,require('/app/backend/node_modules/'+n+'/package.json').version)"], logfile=STAGE / 'dependency-check.log')
    command(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'sh', tag, '-c',
        'cd /app/backend && node --test src/modules/ai/search/*.test.js src/modules/ai/ai.service.retrieval.test.js src/modules/ai/ai.service.web-search.test.js'],
        timeout=120, logfile=STAGE / 'candidate-tests.log')
    say('Candidate dependency load and offline retrieval/security tests passed.')
    active = sql("SELECT (SELECT COUNT(*) FROM app_noa_reservations WHERE status='reserved') + "
                 "(SELECT COUNT(*) FROM app_video_generations WHERE status IN ('pending','queued','processing','storing')) + "
                 "(SELECT COUNT(*) FROM image_generations WHERE status IN ('pending','queued','processing'));")
    if active != '0':
        raise RuntimeError('In-flight financial/media work exists; not stopping app')
    STOPPED = True
    compose('stop', '-t', '90', 'app', logfile=STAGE / 'app-stop.log')
    say('App writers stopped for coordinated DB/media recovery point; MySQL stays online.')
    dump(BACKUP / 'mysql.sql.gz')
    mounts = json.loads(command(['docker', 'inspect', '-f', '{{json .Mounts}}', 'chatbot-app']))
    media = [Path(item['Source']).resolve() for item in mounts]
    if len(media) != 6 or any(not p.is_dir() for p in media):
        raise RuntimeError('Unexpected media mounts')
    REPORT['media_mounts'] = [{'source': item['Source'], 'destination': item['Destination']} for item in mounts]
    command(['tar', '-C', '/', '-czf', str(BACKUP / 'media.tar.gz'), *[str(p).lstrip('/') for p in media]], timeout=600)
    hashes = {name: digest(BACKUP / name) for name in ('source.tar.gz', 'mysql.sql.gz', 'media.tar.gz', 'mysql.preparation.sql.gz')}
    (BACKUP / 'SHA256SUMS').write_text(''.join(value + '  ' + name + '\n' for name, value in hashes.items()))
    command(['sha256sum', '-c', 'SHA256SUMS'], cwd=BACKUP)
    command(['gzip', '-t', 'source.tar.gz', 'mysql.sql.gz', 'media.tar.gz'], cwd=BACKUP, timeout=180)
    REPORT['backup_sha256'] = hashes
    save()
    say('Coordinated backup SHA-256 and archive integrity passed.')
    # Disposable isolated recovery drill; no published network and no named volume.
    drill = BACKUP / 'restore-drill'
    (drill / 'db').mkdir(parents=True)
    (drill / 'media').mkdir()
    envfile = drill / 'restore.env'
    envfile.write_text('MARIADB_ROOT_PASSWORD=' + secrets.token_hex(24) + '\nMARIADB_DATABASE=restore_check\n')
    RESTORE = 'danoa-search-restore-' + STAMP.lower()
    dbimage = command(['docker', 'inspect', '-f', '{{.Image}}', 'chatbot-mysql'])
    command(['docker', 'run', '-d', '--name', RESTORE, '--network', 'none', '--env-file', str(envfile),
             '--mount', 'type=bind,src=' + str(drill / 'db') + ',dst=/var/lib/mysql', dbimage])
    for _ in range(90):
        ready = subprocess.run(['docker', 'exec', RESTORE, 'healthcheck.sh', '--connect', '--innodb_initialized'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if ready.returncode == 0:
            break
        time.sleep(1)
    else:
        raise RuntimeError('Restore database not ready')
    command(['bash', '-o', 'pipefail', '-c',
        'gzip -dc "$1" | docker exec -i "$2" sh -c \'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb -uroot restore_check\'',
        '_', str(BACKUP / 'mysql.sql.gz'), RESTORE], timeout=180)
    tables = sql('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE();', RESTORE, True)
    if tables != sql('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE();'):
        raise RuntimeError('Restore table count mismatch')
    audit_script = """
      const mysql=require('/app/backend/node_modules/mysql2/promise');
      const {auditNoaLedger}=require('/app/backend/src/modules/noa/noa-ledger-integrity.service');
      (async()=>{const pool=mysql.createPool({host:'127.0.0.1',user:'root',password:process.env.MARIADB_ROOT_PASSWORD,database:'restore_check'});
      try{const result=await auditNoaLedger({getConnection:()=>pool.getConnection()});
      console.log(JSON.stringify({healthy:result.healthy,walletsScanned:result.walletsScanned}));
      if(!result.healthy)process.exitCode=1;}finally{await pool.end();}})().catch(()=>{console.error('RESTORED_LEDGER_FAILED');process.exitCode=1});
    """
    REPORT['restored_noa_audit'] = json.loads(command(['docker', 'run', '--rm', '--network', 'container:' + RESTORE,
        '--env-file', str(envfile), '--entrypoint', 'node', tag, '-e', audit_script]))
    command(['tar', '-xzf', str(BACKUP / 'media.tar.gz'), '-C', str(drill / 'media')], timeout=180)
    actual_files = sum(1 for p in (drill / 'media').rglob('*') if p.is_file())
    expected_files = sum(1 for root in media for p in root.rglob('*') if p.is_file())
    if actual_files != expected_files:
        raise RuntimeError('Restored media count mismatch')
    REPORT['restore_drill'] = {'tables': int(tables), 'media_files': actual_files}
    command(['docker', 'rm', '-f', RESTORE])
    RESTORE = None
    if drill.resolve() != BACKUP / 'restore-drill':
        raise RuntimeError('Unsafe drill cleanup path')
    shutil.rmtree(drill)
    say('Isolated restore passed: tables=' + tables + ', media_files=' + str(actual_files))
    for relative in paths:
        copy_scoped(relative)
    set_search('searxng', True)
    command(['docker', 'tag', tag, 'chatbot-main-app:latest'])
    SWITCHED = True
    compose('config', '--quiet')
    compose('up', '-d', '--no-build', '--no-deps', '--force-recreate', 'app', logfile=STAGE / 'app-start.log')
    wait_app()
    STOPPED = False
    running = command(['docker', 'inspect', '-f', '{{.Image}}', 'chatbot-app'])
    if running != command(['docker', 'image', 'inspect', '-f', '{{.Id}}', tag]):
        raise RuntimeError('Running image mismatch')
    REPORT['running_image'] = running
    compose('exec', '-T', 'app', 'npm', '--prefix', 'backend', 'run', 'check:video-generation-readiness', logfile=STAGE / 'video-readiness.log')
    for route in ('/', '/healthz', '/api/health', '/api/health/video-generation', '/studio/video', '/studio/storyboard'):
        code = command(['curl', '-sS', '--max-time', '20', '-o', '/dev/null', '-w', '%{http_code}', 'https://danoa.ir' + route])
        if code != '200':
            raise RuntimeError('Public health failed: ' + route + ' status=' + code)
    check_search()
    provider = sql("SELECT setting_value FROM app_settings WHERE setting_key='ai.web_search.provider';")
    if provider != '"searxng"':
        raise RuntimeError('Provider is not SearXNG-only')
    REPORT['settings_check'] = json.loads(node("""
      const mysql=require('/app/backend/node_modules/mysql2/promise');
      const {SettingsRepository}=require('/app/backend/src/repositories/SettingsRepository');
      const {resolveSearchSettings}=require('/app/backend/src/modules/ai/search/search-settings');
      (async()=>{const pool=mysql.createPool(process.env.DATABASE_URL);try{
        const repo=new SettingsRepository({init:async()=>{},query:(...a)=>pool.query(...a)});
        const cfg=resolveSearchSettings(await repo.getAll());
        if(cfg.provider!=='searxng'||cfg.fallsBackToGemini)throw Error('PROVIDER_MISMATCH');
        console.log(JSON.stringify({provider:cfg.provider,geminiFallback:cfg.fallsBackToGemini}));
      }finally{await pool.end();}})().catch(()=>{console.error('SETTINGS_CHECK_FAILED');process.exitCode=1});
    """))
    REPORT['support_unchanged'] = all(digest(PROJECT / p) == h for p, h in REPORT['protected_support_hashes'].items())
    if not REPORT['support_unchanged']:
        raise RuntimeError('Unrelated source changed')
    current_env = (PROJECT / '.env').read_text()
    strip = lambda value: ''.join(line for line in value.splitlines(keepends=True) if not re.match(r'^(?:SEARXNG_IMAGE|SEARXNG_SECRET)=', line)).rstrip('\r\n')
    REPORT['other_env_unchanged'] = strip(current_env) == strip(OLD_ENV.decode())
    REPORT['mysql_not_restarted'] = REPORT['mysql_started_before'] == command(['docker', 'inspect', '-f', '{{.State.StartedAt}}', 'chatbot-mysql'])
    if not REPORT['other_env_unchanged'] or not REPORT['mysql_not_restarted']:
        raise RuntimeError('Unrelated environment/database runtime changed')
    REPORT['files_verified'] = all(digest(PROJECT / item['path']) == item['sha256'] for item in manifest['files'])
    if not REPORT['files_verified']:
        raise RuntimeError('Deployed file hash mismatch')
    REPORT['admin_card_in_bundle'] = node("const fs=require('fs');const dir='/app/frontend/dist/assets'; const found=fs.readdirSync(dir).filter(f=>f.startsWith('AdminPanel-')&&f.endsWith('.js')).some(f=>fs.readFileSync(dir+'/'+f,'utf8').includes('web-search-settings'));if(!found)process.exitCode=1;else console.log('yes')") == 'yes'
    started = command(['docker', 'inspect', '-f', '{{.State.StartedAt}}', 'chatbot-app'])
    time.sleep(15)
    observed = subprocess.run(['docker', 'logs', '--since', started, '--tail', '200', 'chatbot-app'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT).stdout.decode(errors='replace')
    REPORT['recent_fatal_error_lines'] = len(re.findall(r'(?im)^.*(?:uncaught|unhandled|fatal|\bERROR\b).*$', observed))
    if REPORT['recent_fatal_error_lines']:
        raise RuntimeError('New fatal/error log lines observed')
    REPORT['disk_free_after'] = disk()
    REPORT['resources'] = command(['docker', 'stats', '--no-stream', '--format', '{{.Name}} CPU={{.CPUPerc}} RAM={{.MemUsage}}', 'chatbot-app', 'chatbot-searxng'])
    REPORT['status'] = 'deployed'
    save()
    say('DEPLOYED ' + json.dumps({key: REPORT[key] for key in ('running_image', 'searxng_image', 'settings_check', 'disk_free_after', 'resources')}))
    say('BACKUP ' + str(BACKUP))


try:
    main()
except BaseException as error:
    REPORT['status'] = 'failed'
    REPORT['failure'] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    say('STOPPING: ' + REPORT['failure'])
    try:
        if RESTORE:
            command(['docker', 'rm', '-f', RESTORE])
        if SETTINGS_CHANGED or LEGACY_SETTINGS_RESTORED:
            restore_legacy_settings()
        if SEARCH_CONFIGURED:
            compose('--profile', 'search', 'stop', 'searxng', logfile=STAGE / 'rollback-search.log')
        for relative in reversed(CHANGED):
            previous = BACKUP / 'previous-files' / relative
            target = PROJECT / relative
            if previous.exists():
                shutil.copy2(previous, target)
            elif target.is_file() and digest(target) == digest(STAGE / 'payload' / relative):
                target.unlink()
        if OLD_ENV is not None and CHANGED:
            (PROJECT / '.env').write_bytes(OLD_ENV)
            os.chmod(PROJECT / '.env', 0o600)
        if SWITCHED:
            command(['docker', 'tag', OLD_IMAGE, 'chatbot-main-app:latest'])
        if SWITCHED or STOPPED:
            compose('up', '-d', '--no-build', '--no-deps', '--force-recreate', 'app', logfile=STAGE / 'rollback-app.log')
            wait_app()
        REPORT['status'] = 'rolled_back' if CHANGED or SWITCHED else 'not_deployed'
        save()
        say('Production preserved/restored; original Gemini search settings restored exactly.')
    except BaseException as rollback_error:
        REPORT['rollback_failure'] = type(rollback_error).__name__
        save()
        say('ROLLBACK_INCOMPLETE; inspect private report immediately')
    sys.exit(1)
