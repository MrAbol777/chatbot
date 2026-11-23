import datetime as dt
import gzip
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess as sp
import sys
import tarfile
import time

ROOT = Path('/root/danoa')
PROJECT = ROOT / 'chatbot-main'
STAGE = Path(sys.argv[1])
STAMP = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
BACKUP = ROOT / 'production-backups' / ('pre-personalization-' + STAMP)
IMAGE = 'danoa-personalization:' + STAMP.lower()
APP, DB, SEARCH = 'chatbot-app', 'chatbot-mysql', 'chatbot-searxng'
RESTORE = 'danoa-personalization-restore-' + STAMP.lower()
RELEASE = json.loads((STAGE / 'manifest.json').read_text())
BASE = RELEASE['host']
FILES = RELEASE['files']
SCHEMA = 'backend/migrations/059_personalization.sql'
OVERRIDE = STAGE / 'app-image.json'
REPORT = {'stage': str(STAGE), 'backup': str(BACKUP), 'files': sorted(FILES)}
CHANGED = []
paused = switched = restoring = False
old_compose = []
MIGRATION_STATE = 'not_applied'


def save(phase, **fields):
    REPORT.update(phase=phase, **fields)
    p = STAGE / 'report.json.tmp'
    p.write_text(json.dumps(REPORT, indent=2))
    p.replace(STAGE / 'report.json')
    if BACKUP.is_dir():
        shutil.copyfile(STAGE / 'report.json', BACKUP / 'release-report.json')
    print(json.dumps(dict(phase=phase, **fields)), flush=True)


def run(args, *, input=None, timeout=120, log=None, cwd=PROJECT):
    if log:
        with (STAGE / log).open('ab') as out:
            p = sp.run(args, input=input, text=True, stdout=out, stderr=sp.STDOUT, cwd=cwd, timeout=timeout)
    else:
        p = sp.run(args, input=input, text=True, capture_output=True, cwd=cwd, timeout=timeout)
    if p.returncode:
        raise RuntimeError(f'{args[0]} exited {p.returncode}' + (f'; evidence: {log}' if log else ''))
    return '' if log else p.stdout.strip()


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def inspect(name):
    return json.loads(run(['docker', 'inspect', name]))[0]


def disk(min_gib=2):
    n = shutil.disk_usage(ROOT).free
    check(n >= min_gib * 1024**3, f'Disk below {min_gib} GiB')
    return n


def env(data):
    return dict(v.split('=', 1) for v in data['Config']['Env'] if '=' in v)


def mounts(data):
    return sorted((m['Type'], m['Source'], m['Destination'], m['RW']) for m in data['Mounts'])


def sql(q, container=DB):
    auth = 'MYSQL_ROOT_PASSWORD' if container == DB else 'MARIADB_ROOT_PASSWORD'
    database = '"$MYSQL_DATABASE"' if container == DB else 'restore_check'
    return run(['docker', 'exec', '-i', container, 'sh', '-c',
                'export MYSQL_PWD="$' + auth + '"; exec mariadb -uroot -N -B ' + database], input=q)


def dump(path):
    with path.open('wb') as out, gzip.GzipFile(fileobj=out, mode='wb', compresslevel=1) as gz:
        with (STAGE / 'dump-private.log').open('ab') as log:
            with sp.Popen(['docker', 'exec', DB, 'sh', '-c',
                           'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb-dump -uroot '
                           '--single-transaction --quick --routines --events --triggers --skip-lock-tables "$MYSQL_DATABASE"'],
                          stdout=sp.PIPE, stderr=log) as p:
                shutil.copyfileobj(p.stdout, gz)
                check(p.wait() == 0, 'Logical DB dump failed')
    check(path.stat().st_size > 1000, 'Logical DB dump unexpectedly small')


def verify_archive(names, sums='SHA256SUMS'):
    checksums = {n: sha(BACKUP / n) for n in names}
    (BACKUP / sums).write_text(''.join(h + '  ' + n + '\n' for n, h in checksums.items()))
    run(['gzip', '-t', *names], cwd=BACKUP, timeout=240)
    run(['sha256sum', '-c', sums], cwd=BACKUP, timeout=240)
    return checksums


def status_counts(container=DB):
    tables = ('app_users', 'app_conversations', 'app_noa_wallets', 'app_noa_transaction_logs', 'app_noa_reservations')
    q = ' UNION ALL '.join(f"SELECT '{n}', COUNT(*) FROM {n}" for n in tables) + ';'
    return {n: int(v) for n, v in (r.split('\t') for r in sql(q, container).splitlines())}


ACTIVE = """SELECT
 (SELECT COUNT(*) FROM app_video_generations WHERE status IN ('queued','routing','submitting','submitted','processing','storing')),
 (SELECT COUNT(*) FROM animation_video_jobs WHERE status IN ('queued','processing','retrying','running','submitted','storing')),
 (SELECT COUNT(*) FROM app_chat_turns WHERE status='streaming'),
 (SELECT COUNT(*) FROM image_generations WHERE status IN ('QUEUE','WAITING','RUNNING')),
 (SELECT COUNT(*) FROM app_image_to_image_jobs WHERE status IN ('queued','submitted'));"""
TABLE_Q = ("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND "
           "TABLE_NAME IN ('app_user_personalization','app_user_memories','app_personalization_runs');")
FK_Q = ("SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND "
        "TABLE_NAME IN ('app_user_personalization','app_user_memories') AND REFERENCED_TABLE_NAME='app_users' AND DELETE_RULE='CASCADE';")
SETTINGS_Q = ("SELECT setting_key,setting_value FROM app_settings WHERE setting_key IN "
              "('ai.web_search.provider','ai.web_search.enabled','personalization.enabled','personalization.nightly.enabled') ORDER BY setting_key;")


def drain():
    for _ in range(36):
        counts = [int(x) for x in sql(ACTIVE).split('\t')]
        if not any(counts):
            time.sleep(1)
            if all(int(x) == 0 for x in sql(ACTIVE).split('\t')):
                return
        time.sleep(5)
    raise RuntimeError('Active chat or generation jobs did not drain; no forced stop')


def wait_app():
    for _ in range(55):
        a = inspect(APP)
        if a['State'].get('Health', {}).get('Status') == 'healthy':
            run(['curl', '-fsS', '--max-time', '10', '-o', '/dev/null', 'http://127.0.0.1:3000/healthz'])
            return a
        if a['State']['Status'] in ('exited', 'dead'):
            break
        time.sleep(2)
    raise RuntimeError('App health gate failed')


def atomic_copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name('.' + dst.name + '.' + STAMP + '.tmp')
    shutil.copy2(src, tmp)
    tmp.replace(dst)


def candidate_ignore(directory, names):
    excluded = {'node_modules', 'dist', '.git', '.env', 'coverage', '.release-stage', '.deploy-stage', '.codex', 'out'}
    if Path(directory) == PROJECT / 'backend':
        excluded.update(('data', 'uploads', 'storage', 'admin.json', 'config.json', 'subscriptions.json'))
    return [n for n in names if n in excluded or n.startswith('.env.') or n.endswith('.log')]


def prepare():
    cand = STAGE / 'candidate'
    cand.mkdir()
    for part in ('backend', 'frontend', 'deploy', 'docs', 'scripts'):
        shutil.copytree(PROJECT / part, cand / part, ignore=candidate_ignore)
    for part in ('Dockerfile', '.dockerignore', 'package.json', 'package-lock.json'):
        shutil.copy2(PROJECT / part, cand / part)
    protected = {p: h for p, h in BASE.items() if p not in FILES and
                 ((p.startswith(('backend/src/', 'frontend/src/', 'frontend/public/', 'backend/migrations/')))
                  or p in ('Dockerfile', '.dockerignore', 'backend/package-lock.json', 'frontend/package-lock.json', 'scripts/container-start.sh'))}
    check(all((cand / p).is_file() and sha(cand / p) == h for p, h in protected.items()),
          'Candidate protected source drift')
    for p in FILES:
        atomic_copy(STAGE / 'payload' / p, cand / p)
    check(all(sha(cand / p) == h for p, h in FILES.items()), 'Candidate manifest differs')
    return cand


def main():
    global old_compose, paused, switched, restoring, MIGRATION_STATE
    check(len(FILES) == 33 and all(not Path(p).is_absolute() and '..' not in Path(p).parts for p in FILES),
          'Invalid release paths')
    check(all(sha(STAGE / 'payload' / p) == h for p, h in FILES.items()), 'Upload checksum mismatch')
    app, db, search = (inspect(n) for n in (APP, DB, SEARCH))
    check(app['Image'] == RELEASE['image'], 'Production image changed after comparison')
    check(all(x['State'].get('Health', {}).get('Status') == 'healthy' for x in (app, db)) and search['State']['Running'],
          'Existing service is not healthy/running')
    labels = app['Config']['Labels']
    check(labels['com.docker.compose.project'] == 'chatbot-main', 'Unexpected Compose project')
    config = [Path(x) for x in labels['com.docker.compose.project.config_files'].split(',')]
    check(config[0] == PROJECT / 'docker-compose.yml' and all(p.is_file() for p in config), 'Existing Compose files not found')
    cli = ['docker', 'compose', '-p', 'chatbot-main', '--env-file', str(PROJECT / '.env')]
    old_compose = cli + [v for p in config for v in ('-f', str(p))]
    candidate_compose = old_compose + ['-f', str(OVERRIDE)]
    sha_config = {p: sha(p) for p in [PROJECT / '.env', *config]}
    drift = [p for p, h in BASE.items() if not (PROJECT / p).is_file() or sha(PROJECT / p) != h]
    check(not drift, 'Source changed after comparison: ' + ', '.join(drift[:10]))
    check(all(not (PROJECT / p).exists() for p in set(FILES) - set(BASE)), 'Unexpected destination exists')
    check(sql(TABLE_Q) == '0', 'Unexpected pre-existing personalization tables')
    check(sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' AND ENGINE<>'InnoDB';") == '0',
          'Nontransactional production table')
    settings = sql(SETTINGS_Q)
    check(not any(row.startswith('personalization.') for row in settings.splitlines()), 'Personalization settings already present')
    collation = sql("SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=DATABASE();")
    check(collation == 'utf8mb4_general_ci', 'Unexpected database collation')
    media = [Path(m['Source']) for m in app['Mounts']]
    check(len(media) == 6 and all(p.is_dir() for p in media), 'Unexpected media mounts')
    save('preflight', disk_before=disk(6), old_image=app['Image'], production_base=RELEASE['revision'],
         manifest_sha256=sha(STAGE/'manifest.json'), mysql_started=db['State']['StartedAt'], searxng_started=search['State']['StartedAt'])
    BACKUP.mkdir(mode=0o700)
    for p in FILES:
        if (PROJECT / p).is_file():
            atomic_copy(PROJECT / p, BACKUP / 'previous-files' / p)
    nginx = Path('/etc/nginx')
    run(['tar', '-I', 'gzip -1', '-C', '/',
         *['--exclude=root/danoa/chatbot-main/' + p for p in (
             'data', 'node_modules', 'backend/node_modules', 'frontend/node_modules', 'frontend/dist',
             'backend/data', 'backend/uploads', 'backend/storage')], '--exclude=*.log',
         '-cf', str(BACKUP / 'source.tar.gz'), str(PROJECT).lstrip('/'),
         *[str(p).lstrip('/') for p in config[1:]], str(nginx).lstrip('/')], timeout=600, log='source-backup.log')
    dump(BACKUP / 'mysql.preparation.sql.gz')
    save('source_and_db_backup_verified', sha256=verify_archive(('source.tar.gz', 'mysql.preparation.sql.gz'), 'SHA256SUMS.preparation'))
    disk(5)
    cand = prepare()
    previous_tag = 'danoa-personalization-previous:' + STAMP.lower()
    run(['docker', 'tag', app['Image'], previous_tag])
    REPORT['rollback_image_tag'] = previous_tag
    run(['docker', 'build', '--pull=false', '--build-arg', 'NODE_IMAGE=node:20-alpine',
         '--build-arg', 'NPM_REGISTRY=https://registry.npmjs.org/',
         '--build-arg', 'APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine/',
         '--label', 'org.opencontainers.image.revision=' + RELEASE['revision'],
         '--label', 'ir.danoa.release.manifest=' + sha(STAGE / 'manifest.json'),
         '-t', IMAGE, str(cand)], timeout=1100, log='build.log')
    image_id = run(['docker', 'image', 'inspect', '-f', '{{.Id}}', IMAGE])
    run(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'node', IMAGE,
         '-e', "require.resolve('/app/backend/node_modules/jsdom');require.resolve('/app/backend/node_modules/@mozilla/readability');require('/app/backend/src/modules/personalization/personalization.service');"], log='candidate-check.log')
    OVERRIDE.write_text(json.dumps({'services': {'app': {'image': IMAGE}}}))
    run(candidate_compose + ['config', '--quiet'])
    def config_without_image(cmd):
        value = json.loads(run(cmd + ['config', '--format', 'json']))
        value['services']['app'].pop('image', None)
        return value
    check(config_without_image(old_compose) == config_without_image(candidate_compose), 'Candidate Compose changes more than image')
    save('candidate_built', candidate_image=image_id)
    disk(4)
    drain()
    paused = True
    run(['docker', 'stop', '-t', '90', APP], timeout=105, log='app-stop.log')
    counts = status_counts()
    table_count = sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();")
    dump(BACKUP / 'mysql.sql.gz')
    run(['tar', '-I', 'gzip -1', '-C', '/', '-cf', str(BACKUP / 'media.tar.gz'), *[str(p).lstrip('/') for p in media]],
        timeout=600, log='media-backup.log')
    run(['docker', 'start', APP]); wait_app()
    paused = False
    checksums = verify_archive(('source.tar.gz', 'mysql.preparation.sql.gz', 'mysql.sql.gz', 'media.tar.gz'))
    save('coordinated_backup_verified', sha256=checksums, gzip_test=True)
    disk(4)
    drill = BACKUP / 'restore-drill'
    (drill / 'db').mkdir(parents=True)
    (drill / 'media').mkdir()
    ef = drill / 'restore.env'
    ef.write_text('MARIADB_ROOT_PASSWORD=' + secrets.token_hex(32) + '\nMARIADB_DATABASE=restore_check\n')
    restoring = True
    run(['docker', 'run', '-d', '--name', RESTORE, '--network', 'none', '--memory', '512m', '--cpus', '0.5',
         '--env-file', str(ef), '--mount', 'type=bind,src=' + str(drill/'db') + ',dst=/var/lib/mysql',
         db['Image'], '--character-set-server=utf8mb4', '--collation-server=utf8mb4_general_ci', '--event-scheduler=OFF'])
    for _ in range(90):
        if sp.run(['docker', 'exec', RESTORE, 'healthcheck.sh', '--connect', '--innodb_initialized'],
                  stdout=sp.DEVNULL, stderr=sp.DEVNULL).returncode == 0:
            break
        time.sleep(1)
    else:
        raise RuntimeError('Disposable MariaDB not ready')
    run(['bash', '-o', 'pipefail', '-c',
         '''gzip -dc "$1" | docker exec -i "$2" sh -c 'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb -uroot restore_check' ''',
         '_', str(BACKUP/'mysql.sql.gz'), RESTORE], timeout=300, log='restore-db.log')
    check(sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();", RESTORE) == table_count
          and status_counts(RESTORE) == counts, 'Restored DB count mismatch')
    audit = """const mysql=require('/app/backend/node_modules/mysql2/promise');const {auditNoaLedger}=require('/app/backend/src/modules/noa/noa-ledger-integrity.service');(async()=>{const p=mysql.createPool({host:'127.0.0.1',user:'root',password:process.env.MARIADB_ROOT_PASSWORD,database:'restore_check'});try{const r=await auditNoaLedger({getConnection:()=>p.getConnection()});if(!r.healthy)process.exitCode=1;}finally{await p.end()}})().catch(()=>process.exitCode=1);"""
    run(['docker', 'run', '--rm', '--network', 'container:' + RESTORE, '--env-file', str(ef),
         '--entrypoint', 'node', IMAGE, '-e', audit], timeout=180, log='restore-ledger.log')
    migration = (cand / SCHEMA).read_text()
    for _ in range(2):
        sql(migration, RESTORE)
        check(sql(TABLE_Q, RESTORE) == '3' and sql(FK_Q, RESTORE) == '2' and status_counts(RESTORE) == counts,
              'Migration drill postconditions failed')
    run(['tar', '-xzf', str(BACKUP/'media.tar.gz'), '-C', str(drill/'media')], timeout=300, log='restore-media.log')
    with tarfile.open(BACKUP/'media.tar.gz') as archive:
        expected = sum(x.isfile() for x in archive)
    actual = sum(p.is_file() and not p.is_symlink() for p in (drill/'media').rglob('*'))
    check(actual == expected, 'Restored media count mismatch')
    run(['docker', 'stop', RESTORE]); restoring = False
    save('isolated_restore_verified', db_tables=int(table_count), media_files=actual, noa_ledger='healthy',
         migration_drill='passed twice; 3 tables, 2 FK, same user/Noa counts')
    # Wait under the same lock until the operator has received verified backup evidence.
    for _ in range(150):
        if (STAGE / 'continue-after-backup').is_file():
            break
        time.sleep(2)
    else:
        raise RuntimeError('Verified-backup handoff timed out; production source and schema not changed')
    disk()
    drain()
    check(inspect(APP)['Image'] == app['Image'] and sql(TABLE_Q) == '0' and sql(SETTINGS_Q) == settings
          and all(sha(p) == h for p, h in sha_config.items()), 'Production drift before switch')
    MIGRATION_STATE = 'attempted'
    sql(migration)
    check(sql(TABLE_Q) == '3' and sql(FK_Q) == '2', 'Production migration postconditions failed')
    MIGRATION_STATE = 'applied'
    save('migration_verified', migration=SCHEMA, tables=3, foreign_keys=2)
    for p in FILES:
        atomic_copy(STAGE/'payload'/p, PROJECT/p)
        CHANGED.append(p)
    switched = True
    run(candidate_compose + ['up', '-d', '--no-deps', '--no-build', '--force-recreate', 'app'], timeout=180, log='app-switch.log')
    now = wait_app()
    check(now['Image'] == image_id and mounts(now) == mounts(app) and env(now) == env(app), 'Running app identity, mounts or environment differ')
    for name, old in ((DB, db), (SEARCH, search)):
        current = inspect(name)
        check((current['Id'], current['State']['StartedAt']) == (old['Id'], old['State']['StartedAt']), name + ' was restarted')
    check(sql(SETTINGS_Q) == settings and all(sha(p) == h for p, h in sha_config.items()), 'Protected settings/config drift')
    check(all(sha(PROJECT/p) == h for p,h in FILES.items()) and all(sha(PROJECT/p) == h for p,h in BASE.items() if p not in FILES), 'Host manifest or unrelated files drift')
    for p,h in FILES.items():
        if p.startswith('backend/') and not p.endswith('.test.js'):
            result = run(['docker','exec',APP,'sha256sum','/app/' + p])
            check(result.split()[0] == h, 'Container source mismatch: ' + p)
    health = {}
    for route, expected_code in {'/healthz':'200', '/api/health':'200', '/profile':'200', '/studio/video':'200',
                                 '/studio/storyboard':'200', '/api/health/video-generation':'200', '/api/personalization':'401'}.items():
        code = run(['curl','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://danoa.ir' + route])
        health[route] = code
        check(code == expected_code, f'Public probe {route}: HTTP {code}, expected {expected_code}')
    asset = run(['docker','exec',APP,'node','-e',"""const fs=require('fs'),d='/app/frontend/dist/assets';const f=fs.readdirSync(d).find(f=>f.endsWith('.js')&&fs.readFileSync(d+'/'+f,'utf8').includes('/api/personalization'));if(!f)process.exit(1);console.log(f);"""])
    check(run(['curl','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://danoa.ir/assets/' + asset]) == '200', 'Personalization asset unavailable')
    run(['docker','exec',APP,'npm','--prefix','backend','run','check:video-generation-readiness'], timeout=120, log='video-readiness.log')
    time.sleep(15)
    p = sp.run(['docker','logs','--since',now['State']['StartedAt'],'--tail','300',APP], capture_output=True, text=True, timeout=20)
    check(p.returncode == 0, 'Unable to inspect app startup logs')
    logtext = p.stdout + '\n' + p.stderr
    fatal = sum(any(s in line for s in ('MODULE_NOT_FOUND','UnhandledPromiseRejection','EADDRINUSE','ER_NO_SUCH_TABLE','Fatal error'))
                for line in logtext.splitlines())
    check(fatal == 0 and inspect(APP)['RestartCount'] == 0, 'Fresh fatal startup signal')
    save('complete', status='deployed', running_image=image_id, health=health, asset=asset, disk_after=disk(),
         mysql_restarted=False, searxng_restarted=False, config_unchanged=True, settings_unchanged=True,
         restart_count=0, fatal_log_count=fatal, finished_utc=dt.datetime.now(dt.timezone.utc).isoformat())


try:
    main()
except Exception as err:
    # Never emit a process's command arguments, stderr, environment, or SQL.
    safe = str(err) if isinstance(err, RuntimeError) and type(err) is RuntimeError else type(err).__name__
    save('stopped_at_gate', failure=safe, migration_status=MIGRATION_STATE, status='incomplete')
    try:
        if restoring:
            if sp.run(['docker', 'inspect', RESTORE], stdout=sp.DEVNULL, stderr=sp.DEVNULL).returncode == 0:
                run(['docker', 'stop', RESTORE])
        for p in reversed(CHANGED):
            previous = BACKUP/'previous-files'/p
            if previous.is_file():
                atomic_copy(previous, PROJECT/p)
            else:
                check(sha(PROJECT/p) == FILES[p], 'New file was edited after transfer; cannot move it safely')
                dst = STAGE/'rolled-back-new-files'/p
                dst.parent.mkdir(parents=True, exist_ok=True)
                (PROJECT/p).replace(dst)
        if switched:
            run(old_compose + ['up','-d','--no-deps','--no-build','--force-recreate','app'], timeout=180, log='rollback.log')
        elif paused:
            run(['docker','start',APP])
        if switched or paused:
            check(wait_app()['Image'] == RELEASE['image'], 'Previous app image not restored')
        save('stopped', status='rolled back' if switched or CHANGED else 'incomplete',
             previous_app_healthy=inspect(APP)['State'].get('Health', {}).get('Status') == 'healthy')
    except Exception:
        save('rollback_check_failed', status='incomplete', rollback_requires_attention=True)
    sys.exit(1)
