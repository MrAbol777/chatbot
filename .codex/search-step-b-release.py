"""Authorized Step B. One inherited release lock; no migrations or paid calls."""
import datetime, gzip, hashlib, json, os, re, secrets, shutil, subprocess, sys, tarfile, time, traceback
from pathlib import Path

os.umask(0o077)
ROOT = Path('/root/danoa')
PROJECT = ROOT / 'chatbot-main'
STAGE = Path(sys.argv[1]).resolve()
STAMP = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
BACKUP = ROOT / 'production-backups' / ('pre-searxng-step-b-' + STAMP)
PIN = 'searxng/searxng@sha256:892ed5710603e38f9dc201e6a0b2f3f14dbdb8108edcadac30e55b165c979fb7'
CANDIDATE = 'danoa-search-candidate:' + STAMP
REPORT = {'status': 'preparing', 'started': STAMP, 'backup': str(BACKUP), 'migrations': [], 'provider_target': 'gemini_grounding', 'paid_calls': 0}
OLD_IMAGE = None
APP_STOPPED = False
APP_SWITCHED = False
SEARCH_STARTED = False
CHANGED = []
RESTORE = None
ENV = dict(os.environ)
OVERRIDE = STAGE / 'compose.production.json'

def save(phase, **fields):
    REPORT.update(fields)
    REPORT['phase'] = phase
    (STAGE / 'report.json').write_text(json.dumps(REPORT, indent=2))
    if BACKUP.exists(): (BACKUP / 'release-report.json').write_text(json.dumps(REPORT, indent=2))
    print(json.dumps({'phase': phase, **fields}), flush=True)

def run(args, text=None, timeout=180, logfile=None, cwd=PROJECT):
    if logfile:
        with logfile.open('ab') as log:
            p = subprocess.run(args, input=text, stdout=log, stderr=subprocess.STDOUT, cwd=cwd, env=ENV, text=True, timeout=timeout)
    else:
        p = subprocess.run(args, input=text, capture_output=True, cwd=cwd, env=ENV, text=True, timeout=timeout)
    if p.returncode: raise RuntimeError('Command failed: ' + args[0] + ', exit=' + str(p.returncode) + (', private_log=' + str(logfile) if logfile else ''))
    return '' if logfile else p.stdout.strip()

def inspect(name): return json.loads(run(['docker', 'inspect', name]))[0]
def sha(p):
    h = hashlib.sha256()
    with p.open('rb') as f:
        for block in iter(lambda: f.read(1024*1024), b''): h.update(block)
    return h.hexdigest()
def disk():
    n = shutil.disk_usage('/').free
    if n < 2*1024**3: raise RuntimeError('Disk below 2 GiB; stop and request direction')
    return n
def sql(q, container='chatbot-mysql'):
    auth = 'MARIADB_ROOT_PASSWORD' if container != 'chatbot-mysql' else 'MYSQL_ROOT_PASSWORD'
    db = 'restore_check' if container != 'chatbot-mysql' else '"$MYSQL_DATABASE"'
    return run(['docker','exec','-i',container,'sh','-c','export MYSQL_PWD="$'+auth+'"; exec mariadb -uroot -N -B '+db], text=q)
def compose(*args, override=True, **kw):
    base=['docker','compose','-p','chatbot-main','-f',str(PROJECT/'docker-compose.yml')]
    if override and OVERRIDE.exists(): base += ['-f',str(OVERRIDE)]
    return run(base+['--env-file',str(PROJECT/'.env'),*args], **kw)
def node(code, container='chatbot-app', timeout=90):
    return run(['docker','exec','-i',container,'node','-'], text=code, timeout=timeout)
def dump(p):
    with p.open('wb') as f, gzip.GzipFile(fileobj=f, mode='wb', compresslevel=1) as gz:
        with (STAGE/'dump-private.log').open('ab') as err:
            proc=subprocess.Popen(['docker','exec','chatbot-mysql','sh','-c','export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb-dump -uroot --single-transaction --quick --routines --events --triggers --skip-lock-tables "$MYSQL_DATABASE"'],stdout=subprocess.PIPE,stderr=err)
            shutil.copyfileobj(proc.stdout,gz)
            if proc.wait()!=0: raise RuntimeError('Database dump failed')
    if p.stat().st_size<1000: raise RuntimeError('Dump unexpectedly small')
    run(['gzip','-t',str(p)])
def copy_file(rel):
    dst=PROJECT/rel
    if rel not in CHANGED: CHANGED.append(rel)
    dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(STAGE/'payload'/rel,dst)
def candidate_ignore(directory,names):
    # Names such as storage and data under source modules are application code.
    common=set(shutil.ignore_patterns('node_modules','dist','.git','.env','.env.*','coverage','*.log','.release-stage','.deploy-stage','.codex','out')(directory,names))
    if Path(directory)==PROJECT/'backend':
        common.update(n for n in names if n in ('data','uploads','storage','admin.json','config.json','subscriptions.json'))
    return common
def prepare_candidate(manifest,protected):
    candidate=STAGE/'candidate';candidate.mkdir()
    for name in ('backend','frontend','deploy','docs','scripts'):
        shutil.copytree(PROJECT/name,candidate/name,ignore=candidate_ignore)
    for name in ('Dockerfile','.dockerignore','package.json','package-lock.json'):
        shutil.copy2(PROJECT/name,candidate/name)
    for item in manifest['files']:
        dest=candidate/item['path'];dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(STAGE/'payload'/item['path'],dest)
    missing=[p for p,h in protected.items() if not (candidate/p).is_file()]
    if missing: raise RuntimeError('Protected candidate input missing: '+missing[0])
    if any(sha(candidate/p)!=h for p,h in protected.items()): raise RuntimeError('Unrelated candidate source differs')
    return candidate
def wait_app():
    for _ in range(50):
        a=inspect('chatbot-app')
        if a['State'].get('Health',{}).get('Status')=='healthy':
            run(['curl','-fsS','--max-time','10','-o','/dev/null','http://127.0.0.1:3000/healthz']);return
        if a['State']['Status'] in ('exited','dead'): break
        time.sleep(2)
    raise RuntimeError('App health gate failed')
def probes():
    code="""(async()=>{const out=[];for(let i=0;i<3;i++){const t=Date.now();let x={attempt:i+1};try{const u=new URL('http://searxng:8080/search');u.search=new URLSearchParams({q:'قیمت دلار امروز ایران',format:'json',language:'fa-IR',safesearch:'2'});const r=await fetch(u,{signal:AbortSignal.timeout(12000)});x.http=r.status;if(r.status!==200)x.failure='HTTP';else{try{const d=await r.json();x.results=Array.isArray(d.results)?d.results.length:0;x.unresponsive=d.unresponsive_engines||[];x.validJson=true;if(!x.results)x.failure='empty';}catch{x.failure='JSON';}}}catch(e){x.failure=/Timeout|Abort/.test(e.name)?'timeout':'network';x.code=e.cause?.code||e.name;}x.ms=Date.now()-t;out.push(x);if(i<2)await new Promise(r=>setTimeout(r,5000));}console.log(JSON.stringify(out));})().catch(()=>process.exitCode=1);"""
    out=json.loads(node(code,timeout=65))
    REPORT['searxng_gate']=out
    save('persian_json_probes', probes=out)
    if sum(x.get('http')==200 and x.get('validJson') and x.get('results',0)>0 for x in out)<2: raise RuntimeError('SearXNG Persian JSON gate failed')
    s=inspect('chatbot-searxng')
    if s['Image']!='sha256:'+PIN.split('sha256:')[1] or s['HostConfig']['PortBindings'] not in ({},None): raise RuntimeError('Search digest/port gate failed')

def main():
    global OLD_IMAGE, APP_STOPPED, APP_SWITCHED, SEARCH_STARTED, RESTORE
    manifest=json.loads((STAGE/'manifest.json').read_text())
    if manifest['commit']!='03421a8187f88615d3ffd318fb098f61ec0e97c3' or len(manifest['files'])!=31: raise RuntimeError('Unexpected release manifest')
    for item in manifest['files']:
        p=Path(item['path'])
        if p.is_absolute() or '..' in p.parts or any(x in p.parts for x in ('.env','out','.release-stage','migrations')) or 'SupportCenter' in str(p): raise RuntimeError('Forbidden path')
        if sha(STAGE/'payload'/p)!=item['sha256']: raise RuntimeError('Payload digest mismatch')
    app,db,search=inspect('chatbot-app'),inspect('chatbot-mysql'),inspect('chatbot-searxng')
    if any(x['State'].get('Health',{}).get('Status')!='healthy' for x in (app,db)): raise RuntimeError('Baseline unhealthy')
    OLD_IMAGE=app['Image']
    REPORT.update(commit=manifest['commit'],files=[x['path'] for x in manifest['files']],old_image=OLD_IMAGE,mysql_started_before=db['State']['StartedAt'],disk_free_before=disk())
    env_before=(PROJECT/'.env').read_bytes()
    env_hash=hashlib.sha256(env_before).hexdigest()
    protected_paths=list((PROJECT/'backend/src/modules/video-generation').rglob('*'))+list((PROJECT/'frontend/src/support').glob('SupportCenter.*'))
    protected={str(p.relative_to(PROJECT)):sha(p) for p in protected_paths if p.is_file()}
    # Assemble and validate the private build directory before any production
    # file, setting, service, or backup mutation.
    candidate=prepare_candidate(manifest,protected)
    if sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE<>'InnoDB';")!='0': raise RuntimeError('Non-transactional tables require backup plan')
    before=sql("SELECT setting_value FROM app_settings WHERE setting_key='ai.web_search.provider';")
    REPORT['provider_before']=json.loads(before) if before else None
    REPORT['enabled_before']=sql("SELECT setting_value FROM app_settings WHERE setting_key='ai.web_search.enabled';") or 'not_stored; default=true'
    BACKUP.mkdir(mode=0o700)
    (BACKUP/'previous-files').mkdir()
    for item in manifest['files']:
        p=PROJECT/item['path']
        if p.is_file():
            dest=BACKUP/'previous-files'/item['path'];dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(p,dest)
    run(['tar','-C',str(ROOT),'--exclude=chatbot-main/data','--exclude=chatbot-main/node_modules','--exclude=chatbot-main/backend/node_modules','--exclude=chatbot-main/frontend/node_modules','--exclude=*.log','-czf',str(BACKUP/'source.tar.gz'),'chatbot-main'],timeout=600)
    dump(BACKUP/'mysql.preparation.sql.gz')
    for name in ('source.tar.gz','mysql.preparation.sql.gz'): run(['gzip','-t',str(BACKUP/name)],timeout=180)
    REPORT['preparation_sha256']={n:sha(BACKUP/n) for n in ('source.tar.gz','mysql.preparation.sql.gz')}
    save('fresh_backup_verified',backup=str(BACKUP),sha256=REPORT['preparation_sha256'],gzip_test=True)
    previous_tag='danoa-search-previous:'+STAMP
    run(['docker','tag',OLD_IMAGE,previous_tag]);REPORT['previous_tag']=previous_tag
    # The sole production DB write is this explicitly authorized setting row.
    sql("INSERT INTO app_settings(setting_key,setting_value,category,updated_at) VALUES('ai.web_search.provider','\"gemini_grounding\"','ai',CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),updated_at=VALUES(updated_at);")
    if sql("SELECT setting_value FROM app_settings WHERE setting_key='ai.web_search.provider';")!='"gemini_grounding"': raise RuntimeError('Provider preservation failed')
    save('legacy_provider_persisted',provider_before=REPORT['provider_before'],provider_after='gemini_grounding')
    search_env=dict(x.split('=',1) for x in search['Config']['Env'] if '=' in x)
    secret=search_env.get('SEARXNG_SECRET')
    if not secret: raise RuntimeError('Existing search secret is missing')
    # Private operational override keeps the real .env byte-for-byte unchanged.
    OVERRIDE.write_text(json.dumps({'services':{'app':{'image':CANDIDATE},'searxng':{'image':PIN,'environment':{'SEARXNG_SECRET':secret}}}}))
    del secret,search_env
    for rel in ('docker-compose.yml','deploy/searxng/settings.yml'): copy_file(rel)
    compose('--profile','search','config','--quiet')
    run(['docker','image','inspect',PIN])
    SEARCH_STARTED=True
    compose('--profile','search','up','-d','--no-deps','--no-build','searxng',logfile=STAGE/'search-start.log')
    save('search_started',image=PIN,published_ports=False,warmup_seconds=20)
    time.sleep(20);probes();disk()
    save('building_candidate',candidate=CANDIDATE)
    # Same Node 20 major as production; existing pinned base avoids a registry pull.
    base=run(['docker','image','inspect','-f','{{.Id}}','node:20-alpine'])
    REPORT['node20_base_image']=base
    run(['docker','build','--pull=false','--build-arg','NODE_IMAGE=node:20-alpine','--build-arg','NPM_REGISTRY=https://registry.npmjs.org/','--build-arg','APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine/','--label','org.opencontainers.image.revision='+manifest['commit'],'-t',CANDIDATE,str(candidate)],timeout=1800,logfile=STAGE/'build.log')
    disk()
    test_command='cd /app/backend && node --test src/modules/ai/search/*.test.js src/modules/ai/ai.service.retrieval.test.js src/modules/ai/ai.service.web-search.test.js'
    run(['docker','run','--network','none','--entrypoint','sh',CANDIDATE,'-c',test_command],timeout=120,logfile=STAGE/'candidate-tests.log')
    check="const fs=require('fs');for(const [f,k]of [['query-planner.js','PRIVATE_PERSON'],['searxng-client.js','UNSAFE_RESULT']]){const s=fs.readFileSync('/app/backend/src/modules/ai/search/'+f,'utf8');if(!s.includes(k))throw Error(k);console.log(k,s.split('\\n').filter(l=>l.includes(k)).length);}for(const n of ['@mozilla/readability','jsdom'])console.log(n,require('/app/backend/node_modules/'+n+'/package.json').version);"
    run(['docker','run','--network','none','--entrypoint','node',CANDIDATE,'-e',check],logfile=STAGE/'candidate-dependencies.log')
    save('candidate_offline_tests_passed')
    active=sql("SELECT (SELECT COUNT(*) FROM app_video_generations WHERE status IN ('queued','submitting','submitted','processing','storing'))+(SELECT COUNT(*) FROM app_chat_turns WHERE status='streaming')+(SELECT COUNT(*) FROM image_generations WHERE status IN ('pending','queued','processing'));")
    REPORT['recorded_unknown_video_jobs']=int(sql("SELECT COUNT(*) FROM app_video_generations WHERE status='provider_status_unknown';"))
    if active!='0': raise RuntimeError('Active requests exist; do not interrupt them')
    APP_STOPPED=True
    compose('stop','-t','90','app',logfile=STAGE/'app-stop.log')
    save('writers_paused_for_coordinated_backup',unknown_video_jobs_recorded=REPORT['recorded_unknown_video_jobs'])
    mounts=app['Mounts']
    if len(mounts)!=6 or any(not Path(m['Source']).is_dir() for m in mounts): raise RuntimeError('Unexpected media mounts')
    REPORT['media_mounts']=[{'source':m['Source'],'destination':m['Destination']} for m in mounts]
    dump(BACKUP/'mysql.sql.gz')
    run(['tar','-C','/','-czf',str(BACKUP/'media.tar.gz'),*[m['Source'].lstrip('/') for m in mounts]],timeout=600)
    REPORT['backup_sha256']={n:sha(BACKUP/n) for n in ('source.tar.gz','mysql.preparation.sql.gz','mysql.sql.gz','media.tar.gz')}
    (BACKUP/'SHA256SUMS').write_text(''.join(h+'  '+n+'\n' for n,h in REPORT['backup_sha256'].items()))
    run(['sha256sum','-c','SHA256SUMS'],cwd=BACKUP);run(['gzip','-t','source.tar.gz','mysql.sql.gz','media.tar.gz'],cwd=BACKUP,timeout=180)
    # Resume the unchanged old app while verifying the isolated restore.
    run(['docker','start','chatbot-app']);wait_app();APP_STOPPED=False
    save('coordinated_backup_verified',sha256=REPORT['backup_sha256'],gzip_test=True)
    drill=BACKUP/'restore-drill';(drill/'db').mkdir(parents=True);(drill/'media').mkdir()
    ef=drill/'restore.env';ef.write_text('MARIADB_ROOT_PASSWORD='+secrets.token_hex(24)+'\nMARIADB_DATABASE=restore_check\n')
    RESTORE='danoa-search-restore-'+STAMP.lower()
    run(['docker','run','-d','--name',RESTORE,'--network','none','--memory','512m','--cpus','0.5','--env-file',str(ef),'--mount','type=bind,src='+str(drill/'db')+',dst=/var/lib/mysql',db['Image']])
    for _ in range(90):
        if subprocess.run(['docker','exec',RESTORE,'healthcheck.sh','--connect','--innodb_initialized'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0: break
        time.sleep(1)
    else: raise RuntimeError('Isolated restore database not ready')
    run(['bash','-o','pipefail','-c','gzip -dc "$1" | docker exec -i "$2" sh -c \'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb -uroot restore_check\'','_',str(BACKUP/'mysql.sql.gz'),RESTORE],timeout=180)
    restored_tables=sql('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE();',RESTORE)
    if restored_tables!=sql('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE();'): raise RuntimeError('Restored table count mismatch')
    audit="const mysql=require('/app/backend/node_modules/mysql2/promise');const{auditNoaLedger}=require('/app/backend/src/modules/noa/noa-ledger-integrity.service');(async()=>{const p=mysql.createPool({host:'127.0.0.1',user:'root',password:process.env.MARIADB_ROOT_PASSWORD,database:'restore_check'});try{const r=await auditNoaLedger({getConnection:()=>p.getConnection()});console.log(JSON.stringify({healthy:r.healthy,walletsScanned:r.walletsScanned,walletsWithIssues:r.walletsWithIssues}));if(!r.healthy)process.exitCode=1;}finally{await p.end()}})().catch(()=>process.exitCode=1);"
    run(['docker','run','--network','container:'+RESTORE,'--env-file',str(ef),'--entrypoint','node',CANDIDATE,'-e',audit],timeout=120,logfile=STAGE/'restored-ledger-audit.log')
    run(['tar','-xzf',str(BACKUP/'media.tar.gz'),'-C',str(drill/'media')],timeout=180)
    with tarfile.open(BACKUP/'media.tar.gz') as a: expected=sum(x.isfile() for x in a)
    actual=sum(p.is_file() for p in (drill/'media').rglob('*'))
    if actual!=expected: raise RuntimeError('Restored media count mismatch')
    run(['docker','stop',RESTORE]);RESTORE=None
    REPORT['restore_drill']={'tables':int(restored_tables),'media_files':actual,'noa_ledger':'healthy','isolated':True}
    save('isolated_restore_passed',restore_drill=REPORT['restore_drill'])
    for item in manifest['files']: copy_file(item['path'])
    if (PROJECT/'.env').read_bytes()!=env_before: raise RuntimeError('Production env changed')
    # Compare app runtime settings before replacing its container, without exposing values.
    cfg=json.loads(compose('config','--format','json'))
    old_env=dict(x.split('=',1) for x in app['Config']['Env'] if '=' in x)
    if any(str(v)!=old_env.get(k) for k,v in cfg['services']['app']['environment'].items()): raise RuntimeError('App runtime environment would change')
    run(['docker','tag',CANDIDATE,'chatbot-main-app:latest'])
    APP_SWITCHED=True
    compose('up','-d','--no-build','--no-deps','--force-recreate','app',logfile=STAGE/'app-start.log')
    wait_app()
    a=inspect('chatbot-app')
    if a['Image']!=run(['docker','image','inspect','-f','{{.Id}}',CANDIDATE]): raise RuntimeError('Running image does not match candidate')
    mount_map=lambda x: sorted((m['Source'],m['Destination'],m['RW']) for m in x)
    if mount_map(a['Mounts'])!=mount_map(app['Mounts']): raise RuntimeError('Production mounts changed')
    REPORT['running_image']=a['Image']
    node(check)
    REPORT['safety_constants']={'PRIVATE_PERSON':True,'UNSAFE_RESULT':True}
    # Repository reads only: deliberately bypass DatabaseClient.init() and its schema helpers.
    verify="const mysql=require('/app/backend/node_modules/mysql2/promise');const{SettingsRepository}=require('/app/backend/src/repositories/SettingsRepository');const{resolveSearchSettings}=require('/app/backend/src/modules/ai/search/search-settings');(async()=>{const p=mysql.createPool(process.env.DATABASE_URL);try{const s=await new SettingsRepository({init:async()=>{},query:(...x)=>p.query(...x)}).getAll();const r=resolveSearchSettings(s);console.log(JSON.stringify({provider:r.provider,enabled:s['ai.web_search.enabled']}));if(r.provider!=='gemini_grounding')process.exitCode=1;}finally{await p.end()}})().catch(()=>process.exitCode=1);"
    REPORT['settings']=json.loads(node(verify))
    REPORT['health']={}
    for route in ('/','/healthz','/api/health','/api/health/video-generation','/studio/video','/studio/storyboard'):
        code=run(['curl','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://danoa.ir'+route]);REPORT['health'][route]=code
        if code!='200': raise RuntimeError('Public health failed: '+route+', HTTP '+code)
    run(['docker','exec','chatbot-app','npm','--prefix','backend','run','check:video-generation-readiness'],logfile=STAGE/'video-readiness.log')
    REPORT['admin_card_in_bundle']=node("const fs=require('fs');const d='/app/frontend/dist/assets';if(!fs.readdirSync(d).filter(f=>f.startsWith('AdminPanel-')&&f.endsWith('.js')).some(f=>fs.readFileSync(d+'/'+f,'utf8').includes('web-search-settings')))process.exitCode=1;else console.log('true')")=='true'
    REPORT['protected_source_unchanged']=all(sha(PROJECT/p)==h for p,h in protected.items())
    REPORT['env_unchanged']=sha(PROJECT/'.env')==env_hash
    REPORT['mysql_not_restarted']=inspect('chatbot-mysql')['State']['StartedAt']==db['State']['StartedAt']
    REPORT['files_verified']=all(sha(PROJECT/x['path'])==x['sha256'] for x in manifest['files'])
    if not all(REPORT[k] for k in ('protected_source_unchanged','env_unchanged','mysql_not_restarted','files_verified','admin_card_in_bundle')): raise RuntimeError('Release preservation gate failed')
    probes()
    time.sleep(15)
    logs=run(['docker','logs','--since',a['State']['StartedAt'],'--tail','250','chatbot-app'])
    # docker logs stderr is collected separately below to include warnings/errors.
    raw=subprocess.run(['docker','logs','--since',a['State']['StartedAt'],'--tail','250','chatbot-app'],capture_output=True,text=True)
    lines=(raw.stdout+'\n'+raw.stderr).splitlines()
    errors=[l for l in lines if re.search(r'(?i)\b(?:uncaught|unhandled|fatal|error)\b|attempt failed',l) and not re.search(r'error\s*[:=]\s*(?:null|0|false)',l)]
    REPORT['new_error_count']=len(errors)
    if errors:
        (STAGE/'postdeploy-private.log').write_text('\n'.join(errors));raise RuntimeError('New application errors; inspect private log')
    REPORT['resources']=run(['docker','stats','--no-stream','--format','{{.Name}} CPU={{.CPUPerc}} RAM={{.MemUsage}}','chatbot-app','chatbot-searxng'])
    REPORT['disk_free_after']=disk();REPORT['searxng_image']=PIN;REPORT['runtime_override']=str(OVERRIDE)
    save('complete',status='deployed',image=REPORT['running_image'],provider=REPORT['settings']['provider'],health=REPORT['health'])

try:
    main()
except BaseException as e:
    reason=str(e) if isinstance(e,RuntimeError) else type(e).__name__
    frames=traceback.extract_tb(e.__traceback__)
    frame=frames[-1]
    save('stopping',status='failed',failure=reason,failure_location={'file':Path(frame.filename).name,'line':frame.lineno,'function':frame.name})
    try:
        if RESTORE: run(['docker','stop',RESTORE],timeout=45)
        if SEARCH_STARTED: compose('--profile','search','stop','searxng',logfile=STAGE/'rollback-search.log')
        for rel in reversed(CHANGED):
            previous=BACKUP/'previous-files'/rel
            if previous.is_file(): shutil.copy2(previous,PROJECT/rel)
        # Keep newly added files and all evidence; the old image cannot execute them.
        if APP_SWITCHED:
            run(['docker','tag',OLD_IMAGE,'chatbot-main-app:latest'])
            compose('up','-d','--no-build','--no-deps','--force-recreate','app',override=False,logfile=STAGE/'rollback-app.log');wait_app()
        elif APP_STOPPED:
            run(['docker','start','chatbot-app']);wait_app()
        save('rollback_complete',status='rolled_back' if CHANGED or APP_SWITCHED else 'not_deployed')
    except BaseException as r:
        save('rollback_incomplete',status='rollback_incomplete',rollback_error=type(r).__name__)
    sys.exit(1)
