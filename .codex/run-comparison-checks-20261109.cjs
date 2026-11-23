const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const dir=path.join(__dirname,'comparison-2026-11-09T14-08-27-126Z');
const jobs=[
 ['backend-prompt','backend',['npm','run','test:prompt']],
 ['backend-stream','backend',['npm','run','test:stream']],
 ['backend-auth','backend',['npm','run','test:auth']],
 ['backend-ownership','backend',['node','--test','src/modules/uploads/image-ownership.test.js','src/modules/uploads/uploads.routes.test.js','src/repositories/ConversationOwnership.test.js','src/modules/ownership/historical-ownership-audit.test.js']],
 ['frontend-test','frontend',['npm','test','--','--reporter=json','--outputFile='+path.join(dir,'frontend-test.json')]],
 ['frontend-build','frontend',['npm','run','build']]
];
async function job([name,cwd,args]){
 const log=fs.createWriteStream(path.join(dir,name+'.log'));
 const command=process.platform==='win32'?['cmd.exe',['/d','/s','/c',...args]]:[args[0],args.slice(1)];
 const started=Date.now();
 const p=cp.spawn(command[0],command[1],{cwd:path.join(root,cwd),windowsHide:true,env:{...process.env}});
 let tail='';
 for(const stream of [p.stdout,p.stderr]) stream.on('data',b=>{log.write(b);tail=(tail+b).slice(-16000);});
 const exit=await new Promise((r,j)=>{p.on('error',j);p.on('close',r)});
 log.end();
 const result={name,exit,seconds:Math.round((Date.now()-started)/1000),summary:tail.split(/\r?\n/).filter(s=>/^(ℹ|# (tests|pass|fail|skipped)|.*built in|.*TS\d{4})/.test(s))};
 console.log(JSON.stringify(result));return result;
}
(async()=>{
 const results=[];
 // Bounded parallel local checks; no production or DB integration commands.
 for(let i=0;i<jobs.length;i+=2) results.push(...await Promise.all(jobs.slice(i,i+2).map(job)));
 fs.writeFileSync(path.join(dir,'checks.json'),JSON.stringify(results,null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1});
