'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const dir = path.join(__dirname, 'comparison-2026-11-09T14-08-27-126Z');
const report = require(path.join(dir, 'comparison.json'));
const requested = [...report.changed.map(x => x.path),
  ...report.remoteOnly.filter(p => /^(backend\/src\/modules\/auth\/(routes|service)\.js|frontend\/src\/(components\/chat\/ChatHeader\.(tsx|test\.tsx)|ChatStudioSwitcher\.(css|tsx)))$/.test(p)),
  'backend/package-lock.json','frontend/package.json','frontend/package-lock.json','scripts/container-start.sh'];
const py = String.raw`
import sys,json,base64,pathlib,subprocess,datetime
root=pathlib.Path('/root/danoa/chatbot-main')
def run(args, text=None):
 p=subprocess.run(args,input=text,text=True,capture_output=True,timeout=50)
 if p.returncode: raise RuntimeError('Read-only diagnostic failed')
 return p.stdout
def sql(q):return run(['docker','exec','-i','chatbot-mysql','sh','-c','export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb -uroot -N -B "$MYSQL_DATABASE"'],q)
names=json.load(sys.stdin)
files={p:base64.b64encode((root/p).read_bytes()).decode() for p in names if (root/p).is_file()}
schema=sql("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('uploaded_images','image_access_grants','conversation_owners'); SELECT INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='app_conversations' ORDER BY INDEX_NAME,SEQ_IN_INDEX; SELECT COUNT(*) FROM (SELECT conversation_id FROM app_conversations WHERE conversation_id REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' GROUP BY conversation_id HAVING COUNT(DISTINCT user_id)>1) AS duplicates; SELECT COUNT(*) FROM app_conversations;")
app=json.loads(run(['docker','inspect','chatbot-app']))[0]
uploads=next(pathlib.Path(m['Source']) for m in app['Mounts'] if m['Destination']=='/app/backend/uploads')
image_count=sum(p.is_file() and p.suffix.lower() in ('.png','.jpg','.jpeg','.webp','.gif') for p in uploads.iterdir())
compose=app['Config'].get('Labels',{}).get('com.docker.compose.project.config_files')
image=json.loads(run(['docker','image','inspect',app['Image']]))[0]
print(json.dumps({'files':files,'schemaSummary':schema,'existingUploadFiles':image_count,'composeFiles':compose,'manifestLabel':image['Config'].get('Labels',{}).get('ir.danoa.release.manifest'),'observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat()}))
`;
const cmd = "python3 -B -c \"import base64;exec(base64.b64decode('" + Buffer.from(py).toString('base64') + "'))\"";
const result = cp.spawnSync('ssh',['-T','-o','BatchMode=yes','-o','ConnectTimeout=10','danoa-vps-claude',cmd], {input:JSON.stringify(requested),encoding:'utf8',maxBuffer:10*1024*1024,timeout:120000});
if(result.status !== 0) throw Error('Read-only diagnostic failed: '+result.status);
const data = JSON.parse(result.stdout);
for(const [p,b] of Object.entries(data.files)){
  const dest = path.join(dir,'production-source',p);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,Buffer.from(b,'base64'));
}
delete data.files;
fs.writeFileSync(path.join(dir,'extra-observations.json'),JSON.stringify(data,null,2));
console.log(JSON.stringify(data,null,2));
