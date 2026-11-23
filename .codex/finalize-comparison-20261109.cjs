const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(__dirname,'comparison-2026-11-09T14-08-27-126Z');
const file=path.join(dir,'comparison.json'),r=JSON.parse(fs.readFileSync(file,'utf8'));
const h=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=(...a)=>cp.execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();
const old=JSON.parse(fs.readFileSync(path.join(dir,'local-manifest.json'),'utf8'));
const changes=[];
const final=old.map(f=>{
 const b=fs.readFileSync(path.join(root,f.path));
 const updated={...f,sha256:h(b),textSha256:h(b.includes(0)?b:Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n'))),bytes:b.length};
 if(updated.sha256!==f.sha256)changes.push(f.path);
 return updated;
});
if(changes.some(p=>p!=='backend/package.json'))throw Error('Additional source changed during comparison: '+changes.join(', '));
if(git('rev-parse','HEAD')!==r.localCommit)throw Error('Local commit changed during comparison');
const initialTrackedUntracked=new Set(old.map(f=>f.path));
const nowFiles=git('ls-files','-z').split('\0').concat(git('ls-files','--others','--exclude-standard','-z').split('\0')).filter(Boolean);
// Anything new in the application/deploy trees must be re-reviewed; ignore only known build/runtime artifacts.
const extra=[...new Set(nowFiles)].filter(p=>/^(backend|frontend|deploy|docs|scripts)\//.test(p)&&
 !/(^|\/)(node_modules|dist|coverage|out|test-results)(\/|$)/.test(p)&&
 !/^backend\/(data|storage|uploads|testimage)(\/|$)/.test(p)&&!/^frontend\/frontend\//.test(p)&&
 !/(^|\/)\.env(?:\.|$)/.test(p)&&!/(\.log|\.db|\.tsbuildinfo)$/.test(p)&&
 !['backend/data.json','backend/admin.json','backend/config.json','backend/subscriptions.json'].includes(p)&&
 !initialTrackedUntracked.has(p)&&fs.existsSync(path.join(root,p)));
const reviewedExtra=['backend/src/modules/ownership/historical-ownership-audit.test.js','docs/image-sharing-api.md'];
if(extra.some(p=>!reviewedExtra.includes(p)))throw Error('New application paths need review: '+extra.join(', '));
for(const p of extra){
 const b=fs.readFileSync(path.join(root,p));
 const entry={path:p,sha256:h(b),textSha256:h(b.includes(0)?b:Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n'))),bytes:b.length,category:p.endsWith('.md')?'documentation':'test',tracked:false};
 final.push(entry);r.added.push(entry);changes.push(p);
}
const m=new Map(final.map(f=>[f.path,f]));
r.counts.localFiles=final.length;r.counts.added=r.added.length;
r.changed=r.changed.map(f=>m.get(f.path));r.added=r.added.map(f=>m.get(f.path));
r.localSnapshotFinalizedAt=new Date().toISOString();r.updatedDuringReview=changes;r.localStatus=git('status','--short');
const py=String.raw`
import sys,json,pathlib,hashlib,subprocess,datetime,shutil
data=json.load(sys.stdin);root=pathlib.Path('/root/danoa/chatbot-main')
drift=[]
for p,expected in data['files'].items():
 f=root/p
 if not f.is_file() or hashlib.sha256(f.read_bytes()).hexdigest()!=expected:drift.append(p)
p=subprocess.run(['docker','inspect','chatbot-app'],text=True,capture_output=True,check=True)
a=json.loads(p.stdout)[0]
out={'observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceDriftSinceInitialScan':drift,'image':a['Image'],'health':a['State'].get('Health',{}).get('Status'),'restarts':a['RestartCount'],'started':a['State']['StartedAt'],'diskFree':shutil.disk_usage('/').free}
print(json.dumps(out))
`;
const remote="python3 -B -c \"import base64;exec(base64.b64decode('"+Buffer.from(py).toString('base64')+"'))\"";
const out=cp.spawnSync('ssh',['-T','-o','BatchMode=yes','-o','ConnectTimeout=10','danoa-vps-claude',remote],{input:JSON.stringify({files:Object.fromEntries(Object.entries(r.hostFiles).map(([p,v])=>[p,v.sha256]))}),encoding:'utf8',timeout:90000,maxBuffer:1000000});
if(out.status!==0)throw Error('Final read-only verification unavailable');
r.finalProductionCheck=JSON.parse(out.stdout);
if(r.finalProductionCheck.sourceDriftSinceInitialScan.length||r.finalProductionCheck.image!==r.containers['chatbot-app'].image)throw Error('Production changed during comparison');
fs.writeFileSync(file,JSON.stringify(r,null,2));
fs.writeFileSync(path.join(dir,'local-final-manifest.json'),JSON.stringify(final,null,2));
console.log(JSON.stringify({localUpdatedDuringReview:changes,production:r.finalProductionCheck}));
