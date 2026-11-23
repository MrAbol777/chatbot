"""Install one authorized public key after verified fresh source/DB backups."""
import base64, datetime, gzip, hashlib, json, os, shutil, subprocess, sys
from pathlib import Path

os.umask(0o077)
stage=Path(sys.argv[1]).resolve()
root=Path('/root/danoa/chatbot-main')
stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
backup=Path('/root/danoa/production-backups')/('pre-claude-ssh-'+stamp)
auth=Path('/root/.ssh/authorized_keys')
report={'status':'preparing','backup':str(backup),'services_restarted':False,'database_writes':False,'private_key_uploaded':False}
original=None
installed=False

def save(phase,**fields):
    report.update(fields);report['phase']=phase
    (stage/'report.json').write_text(json.dumps(report,indent=2))
    if backup.exists():(backup/'report.json').write_text(json.dumps(report,indent=2))
    print(json.dumps({'phase':phase,**fields}),flush=True)

def run(args,input=None,timeout=180):
    p=subprocess.run(args,input=input,capture_output=True,text=True,timeout=timeout,cwd=root)
    if p.returncode:raise RuntimeError('Command failed: '+args[0]+', exit='+str(p.returncode))
    return p.stdout.strip()

def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()

def states():
    out={}
    for n in ['chatbot-app','chatbot-mysql']:
        x=json.loads(run(['docker','inspect',n]))[0]
        out[n]={'image':x['Image'],'started':x['State']['StartedAt'],'state':x['State']['Status'],'health':x['State'].get('Health',{}).get('Status')}
    return out

try:
    key=(stage/'public-key.pub').read_text().strip()
    pieces=key.split()
    if len(pieces)!=3 or pieces[0]!='ssh-ed25519' or pieces[2]!='danoa-claude-code-20261105' or '\n' in key:raise RuntimeError('Unexpected public key format')
    base64.b64decode(pieces[1],validate=True)
    if not auth.is_file() or auth.is_symlink() or auth.parent.is_symlink():raise RuntimeError('Unexpected authorized_keys path; stop for review')
    original=auth.read_bytes()
    if any(pieces[1] in line.split() for line in original.decode().splitlines()):raise RuntimeError('Public key already present; no duplicate added')
    before=states()
    if any(x['health']!='healthy' for x in before.values()):raise RuntimeError('Production baseline unhealthy')
    if shutil.disk_usage('/').free<2*1024**3:raise RuntimeError('Disk below 2 GiB; stop')
    if not (root/'.env').is_file():raise RuntimeError('Unexpected source directory')
    env_hash=sha(root/'.env')
    backup.mkdir(mode=0o700)
    shutil.copy2(auth,backup/'authorized_keys.before')
    shutil.copy2('/etc/ssh/sshd_config',backup/'sshd_config.before')
    save('backup_started')
    run(['tar','-C','/root/danoa','--exclude=chatbot-main/data','--exclude=chatbot-main/node_modules','--exclude=chatbot-main/backend/node_modules','--exclude=chatbot-main/frontend/node_modules','--exclude=*.log','-czf',str(backup/'source.tar.gz'),'chatbot-main'],timeout=600)
    with (backup/'mysql.sql.gz').open('wb') as target,gzip.GzipFile(fileobj=target,mode='wb',compresslevel=1) as gz:
        with (stage/'dump-private.log').open('wb') as err:
            p=subprocess.Popen(['docker','exec','chatbot-mysql','sh','-c','export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb-dump -uroot --single-transaction --quick --routines --events --triggers --skip-lock-tables "$MYSQL_DATABASE"'],stdout=subprocess.PIPE,stderr=err)
            shutil.copyfileobj(p.stdout,gz)
            if p.wait()!=0:raise RuntimeError('Database dump failed; no key installed')
    if (backup/'mysql.sql.gz').stat().st_size<1000:raise RuntimeError('Database dump unexpectedly small')
    run(['gzip','-t',str(backup/'source.tar.gz'),str(backup/'mysql.sql.gz')],timeout=180)
    hashes={n:sha(backup/n) for n in ['source.tar.gz','mysql.sql.gz','authorized_keys.before','sshd_config.before']}
    (backup/'SHA256SUMS').write_text(''.join(h+'  '+n+'\n' for n,h in hashes.items()))
    p=subprocess.run(['sha256sum','-c','SHA256SUMS'],cwd=backup,capture_output=True,text=True)
    if p.returncode:raise RuntimeError('Backup checksum verification failed')
    save('backup_verified',sha256=hashes,gzip_test=True,consistency='transactional DB dump; no data migration or media changes; no restore drill for this SSH-only change')
    if auth.read_bytes()!=original:raise RuntimeError('authorized_keys changed concurrently; stop')
    addition=(b'' if original.endswith(b'\n') else b'\n')+key.encode()+b'\n'
    with auth.open('ab') as f:
        f.write(addition);f.flush();os.fsync(f.fileno())
    installed=True
    if auth.read_bytes()!=original+addition:raise RuntimeError('Public key append verification failed')
    if auth.stat().st_mode&0o077:raise RuntimeError('authorized_keys has unsafe group/other permissions')
    run(['/usr/sbin/sshd','-t'])
    after=states()
    if after!=before or sha(root/'.env')!=env_hash:raise RuntimeError('Unexpected runtime/environment change')
    save('public_key_installed',status='installed_pending_client_test',existing_keys_preserved=True,services_unchanged=True,env_unchanged=True,ssh_daemon_reload=False)
except BaseException as e:
    if installed:
        current=auth.read_bytes()
        if current==original+addition:
            auth.write_bytes(original)
            os.chmod(auth,0o600)
    save('stopped',status='not_installed',failure=str(e) if isinstance(e,RuntimeError) else type(e).__name__)
    sys.exit(1)
