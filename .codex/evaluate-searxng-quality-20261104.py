"""Step A only: run the reviewed public-question eval; never deploy/flip settings."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

os.umask(0o077)
STAGE = Path(sys.argv[1]).resolve()
ROOT = Path('/root/danoa/chatbot-main')
TEST = ROOT / 'scripts/search-prototype'
DIAG = Path('/root/danoa/search-json-diagnostic.fGAxMy7C')
IMAGE = 'searxng/searxng@sha256:892ed5710603e38f9dc201e6a0b2f3f14dbdb8108edcadac30e55b165c979fb7'
ENV = dict(os.environ)
REPORT = {'status': 'preparing', 'started': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'searxng_image': IMAGE}
COMPOSE = None
RUNNER = None


def save(phase, **extra):
    (STAGE / 'report.json').write_text(json.dumps(REPORT, indent=2, ensure_ascii=True))
    print(json.dumps({'phase': phase, **extra}, ensure_ascii=True), flush=True)


def run(args, timeout=40, input=None, logfile=None):
    if logfile:
        with logfile.open('ab') as log:
            p = subprocess.run(args, input=input, stdout=log, stderr=subprocess.STDOUT,
                               timeout=timeout, env=ENV, cwd=ROOT, text=True)
    else:
        p = subprocess.run(args, input=input, capture_output=True, timeout=timeout, env=ENV, cwd=ROOT, text=True)
    if p.returncode:
        raise RuntimeError('Command failed: ' + args[0] + ', exit=' + str(p.returncode))
    return '' if logfile else p.stdout.strip()


def inspect(name):
    return json.loads(run(['docker', 'inspect', name]))[0]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def settings_digest():
    rows = run(['docker', 'exec', '-i', 'chatbot-mysql', 'sh', '-c',
                'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb -uroot -N -B "$MYSQL_DATABASE"'],
               input="SELECT setting_key,setting_value FROM app_settings WHERE setting_key LIKE 'ai.web_search.%' ORDER BY setting_key;")
    return hashlib.sha256(rows.encode()).hexdigest()


try:
    app, db, search = inspect('chatbot-app'), inspect('chatbot-mysql'), inspect('chatbot-searxng')
    if search['State']['Running']:
        raise RuntimeError('Search already running; do not alter concurrent work')
    REPORT['baseline'] = {'app_image': app['Image'], 'app_started': app['State']['StartedAt'],
                          'mysql_started': db['State']['StartedAt'], 'settings_digest': settings_digest(),
                          'files': {f: digest(ROOT / f) for f in ['.env', 'docker-compose.yml',
                             'backend/src/modules/ai/ai.service.js', 'backend/src/modules/settings/defaults.js']}}
    TEST.mkdir(parents=True, exist_ok=True)
    REPORT['harness_files'] = {}
    for name in ['eval.cjs', 'questions.fa.json']:
        source, target = STAGE / name, TEST / name
        if target.exists() and digest(target) != digest(source):
            raise RuntimeError('Existing eval differs; do not overwrite ' + name)
        if not target.exists():
            shutil.copy2(source, target)
        REPORT['harness_files'][name] = digest(target)
    search_env = dict(x.split('=', 1) for x in search['Config']['Env'] if '=' in x)
    ENV['DANOA_DIAGNOSTIC_SEARXNG_SECRET'] = search_env['SEARXNG_SECRET']
    COMPOSE = ['docker', 'compose', '-p', 'chatbot-main', '-f', str(ROOT / 'docker-compose.yml'),
               '-f', str(DIAG / 'compose.search.yml'), '--env-file', str(ROOT / '.env'), '--profile', 'search']
    run(COMPOSE + ['config', '--quiet'])
    if IMAGE not in json.loads(run(['docker', 'image', 'inspect', '-f', '{{json .RepoDigests}}', IMAGE])):
        raise RuntimeError('Pinned SearXNG image mismatch')
    # The explicitly requested runner is isolated from app env and data.
    present = subprocess.run(['docker', 'image', 'inspect', 'node:22-alpine'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if present.returncode:
        if shutil.disk_usage('/').free < 2 * 1024**3:
            raise RuntimeError('Disk below 2 GiB; do not pull')
        save('pulling_runner', image='node:22-alpine')
        run(['docker', 'pull', 'node:22-alpine'], timeout=240, logfile=STAGE / 'node-pull.log')
    REPORT['node_image'] = run(['docker', 'image', 'inspect', '-f', '{{.Id}}', 'node:22-alpine'])
    run(COMPOSE + ['up', '-d', '--no-deps', '--no-build', 'searxng'], timeout=60, logfile=STAGE / 'search-start.log')
    search = inspect('chatbot-searxng')
    if search['HostConfig']['PortBindings'] not in (None, {}):
        raise RuntimeError('Search port unexpectedly public')
    save('search_started', warmupSeconds=20, publishedPorts=False)
    time.sleep(20)
    RUNNER = 'danoa-search-eval-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d%H%M%S')
    before = set((TEST / 'out').glob('results-*.json')) if (TEST / 'out').is_dir() else set()
    save('running_eval', questions=20, delayMs=3000, suffix=' ایران', runner=RUNNER)
    # No --rm: keep the stopped diagnostic container and all evidence, as requested.
    run(['docker', 'run', '--name', RUNNER, '--network', 'chatbot-main_default', '--memory', '256m', '--cpus', '0.5',
         '--pids-limit', '64', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
         '--mount', 'type=bind,src=' + str(TEST) + ',dst=/work', '-w', '/work',
         REPORT['node_image'], 'node', 'eval.cjs', '--base', 'http://searxng:8080', '--suffix', ' ایران', '--delay', '3000'],
        timeout=540, logfile=STAGE / 'eval.log')
    after = set((TEST / 'out').glob('results-*.json'))
    created = after - before
    if len(created) != 1:
        raise RuntimeError('Cannot identify this run output uniquely')
    output = created.pop()
    data = json.loads(output.read_text())
    counts, total = {}, 0
    for row in data['rows']:
        for item in row['top'][:5]:
            total += 1
            for engine in set(item.get('engines', [])):
                counts[engine] = counts.get(engine, 0) + 1
    REPORT.update(status='evaluation_complete', output=str(output), summary=data['summary'],
                  top5EngineCounts=counts, top5ResultSlots=total,
                  selected=[r for r in data['rows'] if r['id'] in [1, 5, 8, 10, 14, 17, 18, 20]])
    save('eval_complete', summary=REPORT['summary'], top5EngineCounts=counts, top5ResultSlots=total, output=str(output))
except BaseException as e:
    REPORT['status'] = 'evaluation_incomplete'
    REPORT['error'] = str(e) if isinstance(e, RuntimeError) else type(e).__name__
    save('failure', error=REPORT['error'])
finally:
    if RUNNER:
        try:
            if inspect(RUNNER)['State']['Running']:
                run(['docker', 'stop', RUNNER], timeout=30)
        except BaseException:
            pass
    if COMPOSE:
        try:
            run(COMPOSE + ['stop', 'searxng'], timeout=40, logfile=STAGE / 'search-stop.log')
            REPORT['search_stopped'] = not inspect('chatbot-searxng')['State']['Running']
        except BaseException as e:
            REPORT['stop_error'] = type(e).__name__
    if REPORT.get('baseline'):
        a, d, b = inspect('chatbot-app'), inspect('chatbot-mysql'), REPORT['baseline']
        REPORT['unchanged'] = {'app': a['Image'] == b['app_image'] and a['State']['StartedAt'] == b['app_started'],
                               'mysql': d['State']['StartedAt'] == b['mysql_started'],
                               'search_settings': settings_digest() == b['settings_digest'],
                               'production_runtime_files': all(digest(ROOT / f) == h for f, h in b['files'].items()),
                               'app_healthy': a['State'].get('Health', {}).get('Status') == 'healthy'}
    REPORT['finished'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    save('finished', status=REPORT.get('status'), searchStopped=REPORT.get('search_stopped'),
         unchanged=REPORT.get('unchanged'), report=str(STAGE / 'report.json'))
