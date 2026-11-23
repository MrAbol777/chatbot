"""Backup, candidate build and isolated ownership audit. Never switches the app."""
from pathlib import Path
import sys

# Reuse the already reviewed backup/restore helpers, without its legacy main.
exec((Path(sys.argv[1]) / 'common.py').read_text(), globals())
BACKUP = ROOT / 'production-backups' / ('pre-ownership-release-' + STAMP)
IMAGE = 'danoa-ownership-candidate:' + STAMP.lower()
RESTORE = 'danoa-ownership-audit-' + STAMP.lower()
REPORT = {'stage': str(STAGE), 'backup': str(BACKUP), 'files': sorted(FILES)}
MIGRATIONS = [
    'backend/migrations/060_app_conversations_conversation_id_index.sql',
    'backend/migrations/061_uploaded_images_and_grants.sql',
    'backend/migrations/062_conversation_owners.sql',
]


def phase_one():
    global old_compose, paused, restoring
    check(len(FILES) == 93 and all(not Path(p).is_absolute() and '..' not in Path(p).parts for p in FILES), 'Invalid scope')
    check(all(sha(STAGE/'payload'/p) == h for p,h in FILES.items()), 'Payload checksum mismatch')
    app, db, search = (inspect(n) for n in (APP, DB, SEARCH))
    check(app['Image'] == RELEASE['image'], 'App version changed since scope approval')
    check(all(x['State'].get('Health',{}).get('Status') == 'healthy' for x in (app,db)) and search['State']['Running'], 'Baseline unhealthy')
    drift = [p for p,h in BASE.items() if not (PROJECT/p).is_file() or sha(PROJECT/p) != h]
    check(not drift, 'Production source drift: ' + ', '.join(drift[:6]))
    config = [Path(p) for p in app['Config']['Labels']['com.docker.compose.project.config_files'].split(',')]
    check(config[0] == PROJECT/'docker-compose.yml' and all(p.is_file() for p in config), 'Unexpected Compose topology')
    old_compose = ['docker','compose','-p','chatbot-main','--env-file',str(PROJECT/'.env')] + [v for p in config for v in ('-f',str(p))]
    config_hashes = {str(p):sha(p) for p in [PROJECT/'.env',*config]}
    check(sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('uploaded_images','image_access_grants','conversation_owners');") == '0', 'Ownership tables unexpectedly exist')
    check(sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' AND ENGINE<>'InnoDB';") == '0', 'Nontransactional production tables')
    media = [Path(m['Source']) for m in app['Mounts']]
    check(len(media) == 6 and all(p.is_dir() for p in media), 'Unexpected persistent mounts')
    upload = next(m for m in app['Mounts'] if m['Destination']=='/app/backend/uploads')
    before_settings = sql(SETTINGS_Q)
    save('preflight', disk_before=disk(6), old_image=app['Image'], base_revision=RELEASE['revision'],
         manifest_sha256=sha(STAGE/'manifest.json'), mysql_started=db['State']['StartedAt'], searxng_started=search['State']['StartedAt'])
    BACKUP.mkdir(mode=0o700)
    for p in FILES:
        if (PROJECT/p).is_file():atomic_copy(PROJECT/p,BACKUP/'previous-files'/p)
    run(['tar','-I','gzip -1','-C','/',
         *['--exclude=root/danoa/chatbot-main/'+p for p in (
             'data','node_modules','backend/node_modules','frontend/node_modules','frontend/dist','backend/data','backend/uploads','backend/storage')],
         '--exclude=*.log','-cf',str(BACKUP/'source.tar.gz'),str(PROJECT).lstrip('/'),
         *[str(p).lstrip('/') for p in config[1:]],'etc/nginx'],timeout=600,log='source-backup.log')
    dump(BACKUP/'mysql.preparation.sql.gz')
    save('initial_backup_verified',sha256=verify_archive(('source.tar.gz','mysql.preparation.sql.gz'),'SHA256SUMS.preparation'))
    disk(5)
    cand = prepare()
    tag = 'danoa-ownership-previous:' + STAMP.lower()
    run(['docker','tag',app['Image'],tag]);REPORT['rollback_image_tag']=tag
    run(['docker','build','--pull=false','--build-arg','NODE_IMAGE=node:20-alpine',
         '--build-arg','NPM_REGISTRY=https://registry.npmjs.org/',
         '--build-arg','APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine/',
         '--label','org.opencontainers.image.revision='+RELEASE['revision'],
         '--label','ir.danoa.release.manifest='+sha(STAGE/'manifest.json'),'-t',IMAGE,str(cand)],timeout=1200,log='build.log')
    candidate_id = run(['docker','image','inspect','-f','{{.Id}}',IMAGE])
    # These tests use mocks and temporary files; the container has no network, env file or app mounts.
    run(['docker','run','--rm','--network','none','--entrypoint','npm',IMAGE,'--prefix','backend','run','test:personalization'],timeout=120,log='candidate-personalization.log')
    run(['docker','run','--rm','--network','none','--entrypoint','npm',IMAGE,'--prefix','backend','run','test:ownership'],timeout=150,log='candidate-ownership.log')
    save('candidate_built',candidate_image=candidate_id)
    disk(4);drain()
    paused=True
    run(['docker','stop','-t','90',APP],timeout=105,log='app-backup-pause.log')
    counts = status_counts()
    table_count = sql('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();')
    dump(BACKUP/'mysql.sql.gz')
    run(['tar','-I','gzip -1','-C','/','-cf',str(BACKUP/'media.tar.gz'),*[str(p).lstrip('/') for p in media]],timeout=600,log='media-backup.log')
    run(['docker','start',APP]);wait_app();paused=False
    save('coordinated_backup_verified',sha256=verify_archive(('source.tar.gz','mysql.preparation.sql.gz','mysql.sql.gz','media.tar.gz')),gzip_test=True)
    disk(4)
    drill = BACKUP/'restore-drill'
    (drill/'db').mkdir(parents=True);(drill/'media').mkdir()
    ef = drill/'restore.env'
    ef.write_text('MARIADB_ROOT_PASSWORD='+secrets.token_hex(32)+'\nMARIADB_DATABASE=restore_check\n')
    restoring=True
    run(['docker','run','-d','--name',RESTORE,'--network','none','--memory','512m','--cpus','0.5','--env-file',str(ef),
         '--mount','type=bind,src='+str(drill/'db')+',dst=/var/lib/mysql',db['Image'],
         '--character-set-server=utf8mb4','--collation-server=utf8mb4_general_ci','--event-scheduler=OFF'])
    for _ in range(90):
        if sp.run(['docker','exec',RESTORE,'healthcheck.sh','--connect','--innodb_initialized'],stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode==0:break
        time.sleep(1)
    else:raise RuntimeError('Isolated restore DB not ready')
    run(['bash','-o','pipefail','-c',
         '''gzip -dc "$1" | docker exec -i "$2" sh -c 'export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; exec mariadb -uroot restore_check' ''',
         '_',str(BACKUP/'mysql.sql.gz'),RESTORE],timeout=300,log='restore-db.log')
    check(sql('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();',RESTORE)==table_count and status_counts(RESTORE)==counts,'Isolated DB restore counts differ')
    audit="""const mysql=require('/app/backend/node_modules/mysql2/promise');const{auditNoaLedger}=require('/app/backend/src/modules/noa/noa-ledger-integrity.service');(async()=>{const p=mysql.createPool({host:'127.0.0.1',user:'root',password:process.env.MARIADB_ROOT_PASSWORD,database:'restore_check'});try{const r=await auditNoaLedger({getConnection:()=>p.getConnection()});if(!r.healthy)process.exitCode=1;}finally{await p.end()}})().catch(()=>process.exitCode=1);"""
    run(['docker','run','--rm','--network','container:'+RESTORE,'--env-file',str(ef),'--entrypoint','node',IMAGE,'-e',audit],timeout=180,log='restore-noa-audit.log')
    run(['tar','-xzf',str(BACKUP/'media.tar.gz'),'-C',str(drill/'media')],timeout=300,log='restore-media.log')
    with tarfile.open(BACKUP/'media.tar.gz') as a:expected=sum(x.isfile() for x in a)
    actual=sum(p.is_file() and not p.is_symlink() for p in (drill/'media').rglob('*'))
    check(expected==actual,'Media restore count mismatch')
    migration_checks=[]
    for attempt in range(2):
        for p in MIGRATIONS:sql((cand/p).read_text(),RESTORE)
        tables=sql("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('uploaded_images','image_access_grants','conversation_owners');",RESTORE)
        index=sql("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='app_conversations' AND INDEX_NAME='idx_app_conversations_conversation_id' AND COLUMN_NAME='conversation_id';",RESTORE)
        foreign_key=sql("SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='image_access_grants' AND REFERENCED_TABLE_NAME='uploaded_images' AND DELETE_RULE='RESTRICT';",RESTORE)
        check(tables=='3' and index=='1' and foreign_key=='1' and status_counts(RESTORE)==counts,'Migration drill failed')
        migration_checks.append({'attempt':attempt+1,'tables':3,'index':1,'foreign_key':1})
    # Give the historical audit a SELECT-only account inside the isolated DB.
    readonly_password=secrets.token_hex(32)
    sql("CREATE USER 'ownership_audit'@'127.0.0.1' IDENTIFIED BY '"+readonly_password+"'; GRANT SELECT ON restore_check.* TO 'ownership_audit'@'127.0.0.1';",RESTORE)
    ae=drill/'audit.env'
    ae.write_text('DATABASE_URL=mysql://ownership_audit:'+readonly_password+'@127.0.0.1:3306/restore_check\n')
    del readonly_password
    restored_uploads = drill/'media'/Path(upload['Source']).relative_to('/')
    audit_out=run(['docker','run','--rm','--network','container:'+RESTORE,'--env-file',str(ae),
         '--mount','type=bind,src='+str(restored_uploads)+',dst=/audit-uploads,readonly',
         '--entrypoint','node',IMAGE,'/app/backend/scripts/audit-historical-ownership.js','--uploads-dir','/audit-uploads'],timeout=180)
    raw=json.loads(audit_out)
    # Keep only aggregates and limits in deployment evidence, not even masked examples.
    for section in ('conversations','images'):raw[section].pop('examples',None)
    (STAGE/'ownership-audit-aggregates.json').write_text(json.dumps(raw,indent=2))
    run(['docker','stop',RESTORE]);restoring=False
    check(inspect(APP)['Image']==app['Image'] and inspect(APP)['State'].get('Health',{}).get('Status')=='healthy','Original app unhealthy')
    check(all(sha(Path(p))==h for p,h in config_hashes.items()) and sql(SETTINGS_Q)==before_settings,'Production config or settings changed')
    check(all(sha(PROJECT/p)==h for p,h in BASE.items()),'Production source changed')
    for name,old in ((DB,db),(SEARCH,search)):
        current=inspect(name)
        check((current['Id'],current['State']['StartedAt'])==(old['Id'],old['State']['StartedAt']),name+' was restarted')
    save('audit_complete_awaiting_ownership_policy',status='prepared_not_deployed',db_tables_restored=int(table_count),media_files_restored=actual,
         noa_ledger='healthy',migration_drill=migration_checks,ownership_audit=raw,production_source_unchanged=True,
         production_schema_unchanged=True,production_settings_unchanged=True,mysql_not_restarted=True,searxng_not_restarted=True,
         disk_after=disk(),candidate_image=candidate_id,finished_utc=dt.datetime.now(dt.timezone.utc).isoformat())


try:
    phase_one()
except Exception as exc:
    safe=str(exc) if type(exc) is RuntimeError else type(exc).__name__
    save('stopped_at_gate',status='incomplete',failure=safe)
    try:
        if restoring and sp.run(['docker','inspect',RESTORE],stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode==0:run(['docker','stop',RESTORE])
        if paused:run(['docker','start',APP]);wait_app()
        save('stopped_safely',status='incomplete',original_app_healthy=inspect(APP)['State'].get('Health',{}).get('Status')=='healthy')
    except Exception:save('restore_original_app_check_failed',status='incomplete',needs_attention=True)
    sys.exit(1)
