const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=__dirname,root=path.resolve(base,'..');
const dir=path.join(base,'comparison-2026-11-09T14-08-27-126Z');
const reviewed=require(path.join(dir,'reviewed-file-manifest.json'));
const comp=require(path.join(dir,'comparison.json'));
const files=reviewed.files.filter(f=>!f.path.startsWith('.agents/')&&!f.path.startsWith('.claude/'));
if(files.length!==93)throw Error('Approved scope does not contain 93 paths');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const allowedFixes=new Set(['backend/src/app.js','backend/src/modules/personalization/personalization.test.js']);
const out=fs.mkdtempSync(path.join(base,'ownership-payload-'));
const hashes={};
for(const f of files){
 const src=path.join(root,f.path),b=fs.readFileSync(src);
 if(hash(b)!==f.sha256&&!allowedFixes.has(f.path))throw Error('Unapproved drift: '+f.path);
 const dest=path.join(out,'payload',f.path);
 fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);
 hashes[f.path]=hash(b);
}
const manifest={revision:comp.localCommit,image:comp.containers['chatbot-app'].image,files:hashes,
 host:Object.fromEntries(Object.entries(comp.hostFiles).map(([p,v])=>[p,v.sha256]))};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
const helper=fs.readFileSync(path.join(base,'personalization-deploy-20261106.py'),'utf8');
const split=helper.indexOf('\ntry:\n    main()');
if(split<0)throw Error('Helper boundary not found');
fs.writeFileSync(path.join(out,'common.py'),helper.slice(0,split)+'\n');
fs.copyFileSync(path.join(base,'ownership-release-prepare-20261109.py'),path.join(out,'release.py'));
console.log(JSON.stringify({out,files:files.length,manifestSha256:hash(fs.readFileSync(path.join(out,'manifest.json')))}));
