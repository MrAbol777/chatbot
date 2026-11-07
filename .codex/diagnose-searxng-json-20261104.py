"""Bounded, search-only diagnostics. Never deploy or write app settings/data."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from urllib.parse import urlencode

os.umask(0o077)
STAGE = Path(sys.argv[1]).resolve()
PROJECT = Path('/root/danoa/chatbot-main')
IMAGE = 'searxng/searxng@sha256:892ed5710603e38f9dc201e6a0b2f3f14dbdb8108edcadac30e55b165c979fb7'
REPORT = {'image': IMAGE, 'started': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'requests': []}
ENV = dict(os.environ)
COMPOSE = None


def emit(phase, **details):
    print(json.dumps({'phase': phase, **details}, ensure_ascii=True), flush=True)
    (STAGE / 'report.json').write_text(json.dumps(REPORT, ensure_ascii=True, indent=2))


def run(args, text=None, timeout=40):
    result = subprocess.run(args, input=text, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, timeout=timeout, env=ENV, cwd=PROJECT)
    if result.returncode:
        raise RuntimeError('Command failed: ' + args[0] + ' exit=' + str(result.returncode))
    return result.stdout.strip()


def inspect(name):
    return json.loads(run(['docker', 'inspect', name]))[0]


def sql_digest():
    query = "SELECT setting_key,setting_value FROM app_settings WHERE setting_key LIKE 'ai.web_search.%' ORDER BY setting_key;"
    rows = run(['docker', 'exec', '-i', 'chatbot-mysql', 'sh', '-c',
                'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb -uroot -N -B "$MYSQL_DATABASE"'], text=query)
    return hashlib.sha256(rows.encode()).hexdigest()


def file_digest(relative):
    p = PROJECT / relative
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None


def request_url(host, engine=None):
    params = {'q': 'قیمت دلار ایران', 'format': 'json', 'language': 'fa-IR', 'safesearch': '2'}
    if engine:
        params['engines'] = engine
    return host + '/search?' + urlencode(params)


def app_request(url, config=False):
    # Pass only a public test URL on argv; no token/secret/personal payload.
    js = r"""
    (async()=>{
      const started=performance.now();let status=null;
      try {
        const res=await fetch(process.argv[2],{signal:AbortSignal.timeout(25000)});
        status=res.status;
        const type=res.headers.get('content-type');
        const data=await res.json();
        if(process.argv[3]==='config') {
          console.log(JSON.stringify({status,ms:Math.round(performance.now()-started),
            engines:(data.engines||[]).map(e=>({name:e.name,enabled:e.enabled??null,categories:e.categories||[]}))}));
        } else {
          console.log(JSON.stringify({status,ms:Math.round(performance.now()-started),contentType:type,
            results:Array.isArray(data.results)?data.results.length:null,
            unresponsive_engines:data.unresponsive_engines??null,json:true}));
        }
      } catch(e) {
        console.log(JSON.stringify({status,ms:Math.round(performance.now()-started),json:false,
          error:e.name,code:e.cause?.code||e.code||null}));
      }
    })();
    """
    return json.loads(run(['docker', 'exec', '-i', 'chatbot-app', 'node', '-', url,
                           'config' if config else 'search'], text=js, timeout=32))


def local_request(tool, url):
    started = time.monotonic()
    if tool == 'curl':
        command = ['docker', 'exec', 'chatbot-searxng', 'curl', '-sS', '--max-time', '25',
                   '-w', '\nDANOA_HTTP_STATUS:%{http_code};TIME:%{time_total}', url]
    else:
        command = ['docker', 'exec', 'chatbot-searxng', 'wget', '-S', '-O', '-', '-T', '25', url]
    result = subprocess.run(command, capture_output=True, text=True, timeout=32)
    body = result.stdout
    status, ms = None, round((time.monotonic() - started) * 1000)
    if tool == 'curl':
        body, separator, footer = body.rpartition('\nDANOA_HTTP_STATUS:')
        if separator:
            code, elapsed = footer.split(';TIME:', 1)
            status, ms = int(code), round(float(elapsed) * 1000)
    else:
        found = re.findall(r'HTTP/\S+\s+(\d{3})', result.stderr)
        status = int(found[-1]) if found else None
    try:
        data = json.loads(body)
        return {'status': status, 'ms': ms, 'results': len(data['results']) if isinstance(data.get('results'), list) else None,
                'unresponsive_engines': data.get('unresponsive_engines'), 'json': True, 'tool': tool, 'exit': result.returncode}
    except (ValueError, TypeError):
        return {'status': status, 'ms': ms, 'results': None, 'unresponsive_engines': None,
                'json': False, 'tool': tool, 'exit': result.returncode}


def add_request(phase, sample, result, **extra):
    row = {'origin': phase, 'sample': sample, 'time': datetime.datetime.now(datetime.timezone.utc).isoformat(), **result, **extra}
    REPORT['requests'].append(row)
    emit('request', **row)


try:
    if STAGE.parent != Path('/root/danoa') or not STAGE.name.startswith('search-json-diagnostic.'):
        raise RuntimeError('Unexpected diagnostic staging path')
    app, db, old_search = inspect('chatbot-app'), inspect('chatbot-mysql'), inspect('chatbot-searxng')
    REPORT['baseline'] = {
        'app_image': app['Image'], 'app_started': app['State']['StartedAt'], 'app_restarts': app['RestartCount'],
        'mysql_started': db['State']['StartedAt'], 'mysql_restarts': db['RestartCount'], 'settings_digest': sql_digest(),
        'files': {p: file_digest(p) for p in ['.env', 'docker-compose.yml', 'backend/src/modules/ai/ai.service.js', 'deploy/searxng/settings.yml']}
    }
    if old_search['State']['Running']:
        raise RuntimeError('Search already running; preserve external work')
    digests = json.loads(run(['docker', 'image', 'inspect', '-f', '{{json .RepoDigests}}', IMAGE]))
    if IMAGE not in digests:
        raise RuntimeError('Pinned search image absent; do not pull a different image')
    # Reuse the existing search-only secret privately; never print or put it
    # in .env, source, command-line arguments, or diagnostic reports.
    search_env = dict(v.split('=', 1) for v in old_search['Config'].get('Env', []) if '=' in v)
    ENV['DANOA_DIAGNOSTIC_SEARXNG_SECRET'] = search_env.get('SEARXNG_SECRET') or secrets.token_hex(32)
    compose_text = """services:
  searxng:
    image: """ + IMAGE + """
    container_name: chatbot-searxng
    profiles: [search]
    restart: unless-stopped
    environment:
      SEARXNG_SECRET: ${DANOA_DIAGNOSTIC_SEARXNG_SECRET:?diagnostic secret required}
    volumes:
      - """ + str(STAGE / 'settings.yml') + """:/etc/searxng/settings.yml:ro
    mem_limit: 512m
    cpus: 1.0
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
"""
    (STAGE / 'compose.search.yml').write_text(compose_text)
    COMPOSE = ['docker', 'compose', '-p', 'chatbot-main', '-f', str(PROJECT / 'docker-compose.yml'),
               '-f', str(STAGE / 'compose.search.yml'), '--env-file', str(PROJECT / '.env'), '--profile', 'search']
    run(COMPOSE + ['config', '--quiet'])
    run(COMPOSE + ['up', '-d', '--no-deps', '--no-build', 'searxng'], timeout=60)
    REPORT['search_started'] = inspect('chatbot-searxng')['State']['StartedAt']
    ports = inspect('chatbot-searxng')['HostConfig']['PortBindings']
    if ports not in (None, {}):
        raise RuntimeError('Unexpected public search port')
    emit('started', warmupSeconds=20, portsPublished=False)
    time.sleep(20)
    for sample in range(1, 4):
        add_request('app', sample, app_request(request_url('http://searxng:8080')))
        if sample < 3:
            time.sleep(5)
    available = run(['docker', 'exec', 'chatbot-searxng', 'sh', '-c', 'command -v curl || command -v wget || true'])
    tool = 'curl' if available.endswith('/curl') else 'wget' if available.endswith('/wget') else None
    if tool:
        for sample in range(1, 4):
            add_request('searxng_loopback', sample, local_request(tool, request_url('http://127.0.0.1:8080')))
            if sample < 3:
                time.sleep(5)
    else:
        emit('loopback_skipped', reason='curl and wget unavailable; nothing installed')
    cfg = app_request('http://searxng:8080/config', config=True)
    if cfg.get('status') != 200 or not cfg.get('engines'):
        REPORT['config_failure'] = {k: v for k, v in cfg.items() if k != 'engines'}
        raise RuntimeError('GET /config failed; cannot identify engines')
    wanted = ['google', 'bing', 'startpage', 'mojeek', 'yahoo', 'qwant', 'yandex', 'brave', 'duckduckgo']
    mapping = {}
    for name in wanted:
        exact = [e for e in cfg['engines'] if e['name'].lower() == name]
        candidates = [e for e in cfg['engines'] if e['name'].lower().startswith(name) and 'general' in e['categories']]
        mapping[name] = (exact or candidates or [None])[0]
    REPORT['engine_mapping'] = mapping
    emit('config_engine_mapping', engines=mapping)
    for index, name in enumerate(wanted):
        engine = mapping[name]
        if engine:
            add_request('app_single_engine', name, app_request(request_url('http://searxng:8080', engine['name'])),
                        engine=engine['name'], config_enabled=engine['enabled'])
        else:
            add_request('app_single_engine', name, {'status': None, 'results': None, 'ms': 0,
                        'unresponsive_engines': [], 'error': 'ENGINE_NOT_IN_CONFIG'})
        if index < len(wanted) - 1:
            time.sleep(3)
    REPORT['status'] = 'diagnostics_complete'
except BaseException as error:
    REPORT['status'] = 'diagnostics_incomplete'
    REPORT['error'] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    emit('failure', error=REPORT['error'])
finally:
    if COMPOSE:
        try:
            run(COMPOSE + ['stop', 'searxng'], timeout=45)
            REPORT['search_stopped'] = not inspect('chatbot-searxng')['State']['Running']
        except BaseException as error:
            REPORT['stop_error'] = type(error).__name__
    if REPORT.get('search_started'):
        logs = subprocess.run(['docker', 'logs', '--since', REPORT['search_started'], '--tail', '400', 'chatbot-searxng'],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True).stdout
        filtered = [line for line in logs.splitlines() if re.search(r'error|timeout|timed out|exception|connection reset|failed', line, re.I)][-40:]
        filtered = [re.sub(r'(?i)((?:secret|token|password|api_key)\s*[:=]\s*)[^\s,]+', r'\1[REDACTED]', line) for line in filtered]
        REPORT['filtered_logs'] = filtered
        emit('filtered_logs', lines=filtered)
    if REPORT.get('baseline'):
        app_after, db_after = inspect('chatbot-app'), inspect('chatbot-mysql')
        base = REPORT['baseline']
        REPORT['unchanged'] = {
            'app': app_after['Image'] == base['app_image'] and app_after['State']['StartedAt'] == base['app_started'] and app_after['RestartCount'] == base['app_restarts'],
            'mysql': db_after['State']['StartedAt'] == base['mysql_started'] and db_after['RestartCount'] == base['mysql_restarts'],
            'search_settings': sql_digest() == base['settings_digest'],
            'production_files': all(file_digest(p) == h for p, h in base['files'].items()),
            'app_healthy': app_after['State'].get('Health', {}).get('Status') == 'healthy'
        }
    REPORT['finished'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    emit('finished', status=REPORT.get('status'), searchStopped=REPORT.get('search_stopped'),
         unchanged=REPORT.get('unchanged'), report=str(STAGE / 'report.json'))
