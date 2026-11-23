'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const out=path.join(__dirname,'comparison-'+stamp);fs.mkdirSync(out,{recursive:true});
const git=(...args)=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const excluded=p=>/(^|\/)(node_modules|dist|coverage|test-results|out|\.git|\.codex|\.deploy-backups|\.release-stage|\.deploy-stage)(\/|$)/.test(p)||/^(data|logs|output|tmp|VM|testimage)\//.test(p)||/^backend\/(data|storage|uploads)(\/|$)/.test(p)||/(^|\/)\.env(?:\.|$)/.test(p)&&!p.endsWith('.example')||/\.(log|db|tsbuildinfo)$/.test(p)||/^backend\/(admin|config|subscriptions)\.json$/.test(p);
const accepted=p=>!excluded(p)&&p!=='backend/data.json'&&!p.startsWith('backend/testimage/')&&!p.startsWith('frontend/frontend/')&&(/^(backend|frontend|deploy|docs|scripts|\.agents|\.claude)\//.test(p)||['AGENTS.md','CLAUDE.md','Dockerfile','docker-compose.yml','.dockerignore','.gitignore','package.json','package-lock.json','ecosystem.config.cjs','README.md'].includes(p));
const category=p=>/\.test\.[^/]+$|(^|\/)(tests|__tests__)\//.test(p)?'test':/^(docs|\.agents|\.claude)\//.test(p)||/\.md$/.test(p)?'documentation':/^scripts\//.test(p)?'tooling':/^deploy\//.test(p)||['docker-compose.yml','Dockerfile','.dockerignore','ecosystem.config.cjs'].includes(p)?'deployment':/^backend\/migrations\//.test(p)?'migration':'runtime';
const tracked=git('ls-files','-z').split('\0').filter(Boolean),untracked=git('ls-files','--others','--exclude-standard','-z').split('\0').filter(Boolean);
const selected=[...new Set([...tracked,...untracked])].filter(accepted).sort();
const files=selected.filter(p=>fs.existsSync(path.join(root,p))&&fs.statSync(path.join(root,p)).isFile()).map(p=>{const b=fs.readFileSync(path.join(root,p));return{path:p,sha256:hash(b),textSha256:hash(b.includes(0)?b:Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n'))),bytes:b.length,category:category(p),tracked:tracked.includes(p)}});
const dotenv=require(path.join(root,'backend/node_modules/dotenv'));
const salt=crypto.randomBytes(32).toString('hex');
const envs={};for(const p of ['.env','backend/.env']){const f=path.join(root,p);if(fs.existsSync(f)){const values=dotenv.parse(fs.readFileSync(f));envs[p]=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,hash(Buffer.from(salt+v))]));}}
const payload={files,envs,salt};
const python=String.raw`
import sys,json,pathlib,hashlib,subprocess,os,shutil,re
data=json.load(sys.stdin);root=pathlib.Path('/root/danoa/chatbot-main')
def run(args,text=None):
 r=subprocess.run(args,input=text,capture_output=True,text=True,timeout=45)
 return r
def excluded(p):
 parts=pathlib.PurePosixPath(p).parts
 if any(x in ('node_modules','dist','coverage','test-results','out','.git','.codex','.deploy-backups','.release-stage','.deploy-stage') or x.startswith('.deploy-stage-') or x.startswith('.codex-') for x in parts):return True
 if p.startswith(('data/','logs/','output/','tmp/','VM/','testimage/','backend/data/','backend/storage/','backend/uploads/')):return True
 if any(x.startswith('.env') and not x.endswith('.example') for x in parts):return True
 return p.endswith(('.log','.db','.tsbuildinfo')) or p in ('backend/admin.json','backend/config.json','backend/subscriptions.json')
def accepted(p):return not excluded(p) and p!='backend/data.json' and not p.startswith(('backend/testimage/','frontend/frontend/')) and (p.startswith(('backend/','frontend/','deploy/','docs/','scripts/','.agents/','.claude/')) or p in ('AGENTS.md','CLAUDE.md','Dockerfile','docker-compose.yml','.dockerignore','.gitignore','package.json','package-lock.json','ecosystem.config.cjs','README.md'))
def digest(p):
 b=p.read_bytes();return {'sha256':hashlib.sha256(b).hexdigest(),'textSha256':hashlib.sha256(b if b'\0' in b else b.replace(b'\r\n',b'\n')).hexdigest(),'bytes':len(b)}
inventory={}
for base,dirs,names in os.walk(root):
 dirs[:]=[d for d in dirs if not excluded((pathlib.Path(base)/d).relative_to(root).as_posix()+'/') and not (pathlib.Path(base)/d).is_symlink()]
 for n in names:
  p=pathlib.Path(base)/n;rel=p.relative_to(root).as_posix()
  if accepted(rel) and p.is_file() and not p.is_symlink():inventory[rel]=digest(p)
containers={}
for name in ('chatbot-app','chatbot-mysql','chatbot-searxng'):
 r=run(['docker','inspect',name])
 if r.returncode:containers[name]={'missing':True};continue
 x=json.loads(r.stdout)[0];containers[name]={'image':x['Image'],'revision':x['Config'].get('Labels',{}).get('org.opencontainers.image.revision'),'state':x['State']['Status'],'health':x['State'].get('Health',{}).get('Status'),'started':x['State']['StartedAt'],'restarts':x['RestartCount'],'ports':x['HostConfig']['PortBindings'],'mounts':[{'source':m['Source'],'destination':m['Destination']} for m in x['Mounts']]}
backendPaths=[p for p in inventory if p.startswith('backend/') or p.startswith('docs/video-prompts/')]
node="const fs=require('fs'),c=require('crypto');const names="+json.dumps(backendPaths)+";const out={};for(const f of names){const p='/app/'+f;if(fs.existsSync(p)&&fs.statSync(p).isFile()){const b=fs.readFileSync(p);out[f]=c.createHash('sha256').update(b.includes(0)?b:Buffer.from(b.toString('utf8').replace(/\\r\\n/g,'\\n'))).digest('hex');}}console.log(JSON.stringify(out));"
r=run(['docker','exec','-i','chatbot-app','node','-'],node);runtime=json.loads(r.stdout) if r.returncode==0 else {'error':'runtime_hash_read_failed'}
envCode="const fs=require('fs'),c=require('crypto'),d=require('/app/backend/node_modules/dotenv');const result={};const envs="+json.dumps(data['envs'])+";const salt="+json.dumps(data['salt'])+";for(const [p,local] of Object.entries(envs)){const f='/app/'+p;const actual=p==='.env'?'/host-not-mounted':f;result[p]={};}"
# Host .env values never enter stdout; only salted fingerprints are compared.
envCompare={}
for rel,local in data['envs'].items():
 p=root/rel
 if not p.is_file():envCompare[rel]={'remoteExists':False};continue
 text=p.read_text();remote={}
 # Parse through the same dotenv package, without exposing the parsed values.
 js="const fs=require('fs'),c=require('crypto'),d=require('/app/backend/node_modules/dotenv');const text=JSON.parse(fs.readFileSync(0,'utf8'));const o={};for(const[k,v]of Object.entries(d.parse(text)))o[k]=c.createHash('sha256').update("+json.dumps(data['salt'])+"+v).digest('hex');process.stdout.write(JSON.stringify(o));"
 r=run(['docker','exec','-i','chatbot-app','node','-e',js],json.dumps(text))
 if r.returncode:envCompare[rel]={'remoteExists':True,'comparison':'unavailable'};continue
 remote=json.loads(r.stdout);keys=set(remote)|set(local)
 envCompare[rel]={'remoteExists':True,'same':local==remote,'differentKeys':sorted(k for k in keys if k in local and k in remote and local[k]!=remote[k]),'localOnlyKeys':sorted(set(local)-set(remote)),'remoteOnlyKeys':sorted(set(remote)-set(local))}
q="SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='app_users' AND COLUMN_NAME='user_id') OR TABLE_NAME IN ('app_user_personalization','app_user_memories','app_personalization_runs')) ORDER BY TABLE_NAME,ORDINAL_POSITION; SELECT setting_key,setting_value FROM app_settings WHERE setting_key IN ('ai.web_search.provider','ai.web_search.enabled','personalization.enabled','personalization.nightly.enabled');"
r=run(['docker','exec','-i','chatbot-mysql','sh','-c','export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mariadb -uroot -N -B "$MYSQL_DATABASE"'],q)
health={}
for route in ('/healthz','/api/health'):
 r2=run(['curl','-sS','--max-time','10','-o','/dev/null','-w','%{http_code}','https://danoa.ir'+route]);health[route]=r2.stdout.strip()
print(json.dumps({'hostFiles':inventory,'runtimeFiles':runtime,'containers':containers,'envComparison':envCompare,'dbSchemaAndSafeSettings':r.stdout.strip() if r.returncode==0 else 'unavailable','disk':shutil.disk_usage('/')._asdict(),'health':health,'remoteGit':(root/'.git').exists()}))
`;
const remote="python3 -B -c \"import base64;exec(base64.b64decode('"+Buffer.from(python).toString('base64')+"'))\"";
const res=cp.spawnSync('ssh',['-T','-o','BatchMode=yes','-o','ConnectTimeout=10','danoa-vps-claude',remote],{input:JSON.stringify(payload),encoding:'utf8',maxBuffer:15*1024*1024,timeout:150000});
if(res.status!==0){console.error('Read-only SSH comparison failed',res.status,res.stderr?.slice(0,200));process.exit(1)}
const observed=JSON.parse(res.stdout);
const localMap=Object.fromEntries(files.map(x=>[x.path,x]));
const changed=[],added=[],same=[],lineEndings=[];
for(const f of files){const r=observed.hostFiles[f.path];if(!r)added.push(f);else if(f.textSha256===r.textSha256){same.push(f.path);if(f.sha256!==r.sha256)lineEndings.push(f.path)}else changed.push(f)}
const remoteOnly=Object.keys(observed.hostFiles).filter(p=>!localMap[p]).sort();
const runtimeDrift=Object.entries(observed.runtimeFiles).filter(([p,h])=>observed.hostFiles[p]?.textSha256!==h).map(([p])=>p);
const missingFromRuntime=Object.keys(observed.hostFiles).filter(p=>p.startsWith('backend/')&&!observed.runtimeFiles[p]);
const report={comparedAt:new Date().toISOString(),localCommit:git('rev-parse','HEAD'),localBranch:git('branch','--show-current'),localStatus:git('status','--short'),counts:{localFiles:files.length,same:same.length,changed:changed.length,added:added.length,remoteOnly:remoteOnly.length,lineEndingsOnly:lineEndings.length},changed,added,remoteOnly,lineEndingsOnly:lineEndings,runtimeDrift,missingFromRuntime,localDeletedTracked:tracked.filter(p=>accepted(p)&&!fs.existsSync(path.join(root,p))),...observed};
fs.writeFileSync(path.join(out,'comparison.json'),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(out,'local-manifest.json'),JSON.stringify(files,null,2));
console.log(JSON.stringify({report:path.join(out,'comparison.json'),counts:report.counts,localCommit:report.localCommit,localBranch:report.localBranch,health:observed.health,disk:observed.disk,runtimeDrift,missingFromRuntime,dbSchemaAndSafeSettings:observed.dbSchemaAndSafeSettings},null,2));
