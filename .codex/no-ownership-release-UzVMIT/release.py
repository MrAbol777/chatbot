"""Approved independent release. No ownership schema, grants, quarantine or backfill."""
from pathlib import Path
import sys
exec((Path(sys.argv[1])/'common.py').read_text(), globals())
BACKUP=ROOT/'production-backups'/('pre-chat-no-ownership-'+STAMP)
IMAGE='danoa-chat-no-ownership:'+STAMP.lower()
RESTORE='danoa-chat-restore-'+STAMP.lower()
REPORT={'stage':str(STAGE),'backup':str(BACKUP),'files':sorted(FILES),'deferred':RELEASE['deferred'],'policy':RELEASE['policy']}
OWNERSHIP_Q="SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('uploaded_images','image_access_grants','conversation_owners');"
SETTINGS_ALL="SELECT setting_key, setting_value FROM app_settings ORDER BY setting_key;"


def settings_fingerprint():
    return hashlib.sha256(sql(SETTINGS_ALL).encode()).hexdigest()


def deploy():
    global old_compose, paused, switched, restoring
    check(len(FILES)==63 and not any(p.startswith(('backend/migrations/','backend/scripts/ownership/')) for p in FILES),'Release scope is not the approved independent subset')
    check(not set(FILES).intersection(RELEASE['deferred']),'Deferred path in payload')
    check(all(sha(STAGE/'payload'/p)==h for p,h in FILES.items()),'Upload checksum mismatch')
    app,db,search=(inspect(n) for n in (APP,DB,SEARCH))
    check(app['Image']==RELEASE['image'],'Production image changed')
    check(all(v['State'].get('Health',{}).get('Status')=='healthy' for v in (app,db)) and search['State']['Running'],'Existing service unhealthy')
    check(all((PROJECT/p).is_file() and sha(PROJECT/p)==h for p,h in BASE.items()),'Production source changed after review')
    check(sql(OWNERSHIP_Q)=='0','Ownership tables unexpectedly present')
    check(sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' AND ENGINE<>'InnoDB';")=='0','Nontransactional tables require separate backup plan')
    config=[Path(p) for p in app['Config']['Labels']['com.docker.compose.project.config_files'].split(',')]
    check(config[0]==PROJECT/'docker-compose.yml' and all(p.is_file() for p in config),'Unknown Compose configuration')
    old_compose=['docker','compose','-p','chatbot-main','--env-file',str(PROJECT/'.env')]+[v for p in config for v in ('-f',str(p))]
    new_compose=old_compose+['-f',str(OVERRIDE)]
    config_hashes={p:sha(p) for p in [PROJECT/'.env',*config]}
    settings_before=settings_fingerprint()
    media=[Path(m['Source']) for m in app['Mounts']]
    check(len(media)==6 and all(p.is_dir() for p in media),'Unexpected persistent mounts')
    save('preflight',disk_before=disk(6),old_image=app['Image'],revision=RELEASE['revision'],manifest_sha256=sha(STAGE/'manifest.json'),migrations=[],ownership_changes=False)
    BACKUP.mkdir(mode=0o700)
    for p in FILES:
        if (PROJECT/p).is_file():atomic_copy(PROJECT/p,BACKUP/'previous-files'/p)
    run(['tar','-I','gzip -1','-C','/',*['--exclude=root/danoa/chatbot-main/'+p for p in (
         'data','node_modules','backend/node_modules','frontend/node_modules','frontend/dist','backend/data','backend/uploads','backend/storage')],
         '--exclude=*.log','-cf',str(BACKUP/'source.tar.gz'),str(PROJECT).lstrip('/'),*[str(p).lstrip('/') for p in config[1:]],'etc/nginx'],timeout=600,log='source-backup.log')
    dump(BACKUP/'mysql.preparation.sql.gz')
    save('initial_backup_verified',sha256=verify_archive(('source.tar.gz','mysql.preparation.sql.gz'),'SHA256SUMS.preparation'))
    cand=prepare();disk(5)
    rollback_tag='danoa-chat-previous:'+STAMP.lower()
    run(['docker','tag',app['Image'],rollback_tag]);REPORT['rollback_image_tag']=rollback_tag
    run(['docker','build','--pull=false','--build-arg','NODE_IMAGE=node:20-alpine',
         '--build-arg','NPM_REGISTRY=https://registry.npmjs.org/','--build-arg','APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine/',
         '--label','org.opencontainers.image.revision='+RELEASE['revision'],'--label','ir.danoa.release.manifest='+sha(STAGE/'manifest.json'),
         '-t',IMAGE,str(cand)],timeout=1200,log='build.log')
    image_id=run(['docker','image','inspect','-f','{{.Id}}',IMAGE])
    for suite in ('test:personalization','test:prompt','test:auth','test:stream'):
        run(['docker','run','--rm','--network','none','--entrypoint','npm',IMAGE,'--prefix','backend','run',suite],timeout=180,log=suite.replace(':','-')+'.log')
    # Verify old authorization modules, financial/video code and source imports in the actual candidate.
    candidate_probe="""const fs=require('fs');for(const p of ['app.js','modules/ai/ai.controller.js','modules/ai/ai.service.js','repositories/DatabaseClient.js']){const s=fs.readFileSync('/app/backend/src/'+p,'utf8');if(/require\\([^\\n]*(?:ConversationOwnership|ImageOwnership|image-authorization|uploaded-image-store|image-sharing|conversation-access)/.test(s))throw new Error('deferred import');}if(!fs.readFileSync('/app/backend/src/app.js','utf8').includes(\"app.use('/api/personalization', createCookieCsrfProtection(\"))throw new Error('CSRF missing');require.resolve('/app/backend/node_modules/jsdom');require.resolve('/app/backend/node_modules/@mozilla/readability');"""
    run(['docker','run','--rm','--network','none','--entrypoint','node',IMAGE,'-e',candidate_probe],log='candidate-contract.log')
    OVERRIDE.write_text(json.dumps({'services':{'app':{'image':IMAGE}}}))
    run(new_compose+['config','--quiet'])
    def rendered(cmd):
        v=json.loads(run(cmd+['config','--format','json']));v['services']['app'].pop('image',None);return v
    check(rendered(old_compose)==rendered(new_compose),'Compose differs beyond app image')
    save('candidate_built',candidate_image=image_id)
    disk(4);drain();paused=True
    run(['docker','stop','-t','90',APP],timeout=105,log='app-backup-pause.log')
    counts=status_counts();table_count=sql('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();')
    dump(BACKUP/'mysql.sql.gz')
    run(['tar','-I','gzip -1','-C','/','-cf',str(BACKUP/'media.tar.gz'),*[str(p).lstrip('/') for p in media]],timeout=600,log='media-backup.log')
    run(['docker','start',APP]);wait_app();paused=False
    save('coordinated_backup_verified',sha256=verify_archive(('source.tar.gz','mysql.preparation.sql.gz','mysql.sql.gz','media.tar.gz')),gzip_test=True)
    disk(4)
    drill=BACKUP/'restore-drill';(drill/'db').mkdir(parents=True);(drill/'media').mkdir()
    ef=drill/'restore.env';ef.write_text('MARIADB_ROOT_PASSWORD='+secrets.token_hex(32)+'\nMARIADB_DATABASE=restore_check\n')
    restoring=True
    run(['docker','run','-d','--name',RESTORE,'--network','none','--memory','512m','--cpus','0.5','--env-file',str(ef),
         '--mount','type=bind,src='+str(drill/'db')+',dst=/var/lib/mysql',db['Image'],
         '--character-set-server=utf8mb4','--collation-server=utf8mb4_general_ci','--event-scheduler=OFF'])
    for _ in range(90):
        if sp.run(['docker','exec',RESTORE,'healthcheck.sh','--connect','--innodb_initialized'],stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode==0:break
        time.sleep(1)
    else:raise RuntimeError('Disposable DB not ready')
    run(['bash','-o','pipefail','-c',
         '''gzip -dc "$1" | docker exec -i "$2" sh -c 'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb -uroot restore_check' ''',
         '_',str(BACKUP/'mysql.sql.gz'),RESTORE],timeout=300,log='restore-db.log')
    check(sql('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();',RESTORE)==table_count and status_counts(RESTORE)==counts,'Restored table/row counts differ')
    audit="""const m=require('/app/backend/node_modules/mysql2/promise');const{auditNoaLedger}=require('/app/backend/src/modules/noa/noa-ledger-integrity.service');(async()=>{const p=m.createPool({host:'127.0.0.1',user:'root',password:process.env.MARIADB_ROOT_PASSWORD,database:'restore_check'});try{const r=await auditNoaLedger({getConnection:()=>p.getConnection()});if(!r.healthy)process.exitCode=1;}finally{await p.end()}})().catch(()=>process.exitCode=1);"""
    run(['docker','run','--rm','--network','container:'+RESTORE,'--env-file',str(ef),'--entrypoint','node',IMAGE,'-e',audit],timeout=180,log='restore-noa-audit.log')
    run(['tar','-xzf',str(BACKUP/'media.tar.gz'),'-C',str(drill/'media')],timeout=300,log='restore-media.log')
    with tarfile.open(BACKUP/'media.tar.gz') as a:expected=sum(x.isfile() for x in a)
    actual=sum(p.is_file() and not p.is_symlink() for p in (drill/'media').rglob('*'))
    check(actual==expected,'Restored media count differs')
    run(['docker','stop',RESTORE]);restoring=False
    save('backup_restore_verified',db_tables_restored=int(table_count),media_files_restored=actual,noa_ledger='healthy',migrations=[])
    # Operator handoff to report exact verified backup paths/checksums; same lock remains held.
    for _ in range(150):
        if (STAGE/'continue-after-backup').is_file():break
        time.sleep(2)
    else:raise RuntimeError('Backup handoff timed out; no production source changed')
    disk();drain()
    check(inspect(APP)['Image']==app['Image'] and sql(OWNERSHIP_Q)=='0','App/schema drift before switch')
    check(all(sha(p)==h for p,h in config_hashes.items()) and settings_fingerprint()==settings_before,'Config/settings drift before switch')
    for p in FILES:
        atomic_copy(STAGE/'payload'/p,PROJECT/p);CHANGED.append(p)
    switched=True
    run(new_compose+['up','-d','--no-deps','--no-build','--force-recreate','app'],timeout=180,log='app-switch.log')
    now=wait_app()
    check(now['Image']==image_id and mounts(now)==mounts(app) and env(now)==env(app),'Image/mount/environment mismatch')
    for name,old in ((DB,db),(SEARCH,search)):
        current=inspect(name);check((current['Id'],current['State']['StartedAt'])==(old['Id'],old['State']['StartedAt']),name+' restarted')
    check(sql(OWNERSHIP_Q)=='0' and sql('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();')==table_count,'Schema changed unexpectedly')
    check(all(sha(p)==h for p,h in config_hashes.items()) and settings_fingerprint()==settings_before,'Config/settings changed')
    check(all(sha(PROJECT/p)==h for p,h in FILES.items()) and all(sha(PROJECT/p)==h for p,h in BASE.items() if p not in FILES),'Host source differs from manifest or protected baseline')
    for p,h in FILES.items():
        if p.startswith('backend/'):
            check(run(['docker','exec',APP,'sha256sum','/app/'+p]).split()[0]==h,'Container source mismatch: '+p)
    health={}
    for route,expected_code in {'/healthz':'200','/api/health':'200','/profile':'200','/studio':'200','/studio/video':'200',
          '/studio/storyboard':'200','/api/health/video-generation':'200','/api/personalization':'401',
          '/api/uploads/images/11111111-1111-4111-8111-111111111111':'401'}.items():
        code=run(['curl','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://danoa.ir'+route]);health[route]=code
        check(code==expected_code,'Public HTTP gate failed: '+route+', HTTP '+code)
    asset=run(['docker','exec',APP,'node','-e',"const f=require('fs'),d='/app/frontend/dist/assets';const n=f.readdirSync(d).find(n=>n.endsWith('.js')&&f.readFileSync(d+'/'+n,'utf8').includes('danoa_text_size'));if(!n)process.exit(1);console.log(n);"])
    check(run(['curl','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://danoa.ir/assets/'+asset])=='200','New UI asset missing from domain')
    run(['docker','exec',APP,'npm','--prefix','backend','run','check:video-generation-readiness'],timeout=120,log='video-readiness.log')
    time.sleep(15)
    logs=sp.run(['docker','logs','--since',now['State']['StartedAt'],'--tail','300',APP],text=True,capture_output=True,timeout=20)
    check(logs.returncode==0,'Startup log unavailable')
    fatal=sum(any(word in line for word in ('MODULE_NOT_FOUND','UnhandledPromiseRejection','EADDRINUSE','ER_NO_SUCH_TABLE','Fatal error')) for line in (logs.stdout+'\n'+logs.stderr).splitlines())
    check(fatal==0 and inspect(APP)['RestartCount']==0,'Fresh startup failure')
    save('complete',status='deployed',running_image=image_id,health=health,ui_asset=asset,ownership_tables=0,backfill_executed=False,
         quarantined_records=0,migrations=[],stored_settings_unchanged=True,env_unchanged=True,mounts_unchanged=True,
         protected_source_unchanged=True,mysql_restarted=False,searxng_restarted=False,restart_count=0,fatal_log_count=fatal,
         disk_after=disk(),finished_utc=dt.datetime.now(dt.timezone.utc).isoformat())


try:
    deploy()
except Exception as exc:
    safe=str(exc) if type(exc) is RuntimeError else type(exc).__name__
    save('stopped_at_gate',status='incomplete',failure=safe)
    try:
        if restoring and sp.run(['docker','inspect',RESTORE],stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode==0:run(['docker','stop',RESTORE])
        for p in reversed(CHANGED):
            old=BACKUP/'previous-files'/p
            if old.is_file():atomic_copy(old,PROJECT/p)
            else:
                check(sha(PROJECT/p)==FILES[p],'New file edited since upload; cannot move safely')
                dst=STAGE/'rolled-back-new-files'/p;dst.parent.mkdir(parents=True,exist_ok=True);(PROJECT/p).replace(dst)
        if switched:run(old_compose+['up','-d','--no-deps','--no-build','--force-recreate','app'],timeout=180,log='rollback.log')
        elif paused:run(['docker','start',APP])
        if switched or paused:check(wait_app()['Image']==RELEASE['image'],'Old app failed to recover')
        save('stopped_safely',status='rolled back' if switched else 'incomplete',original_app_healthy=inspect(APP)['State'].get('Health',{}).get('Status')=='healthy')
    except Exception:save('rollback_check_failed',status='incomplete',needs_attention=True)
    sys.exit(1)
