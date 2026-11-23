const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const base=__dirname,root=path.resolve(base,'..'),reviewDir=path.join(base,'comparison-2026-11-09T14-08-27-126Z');
const reviewed=require(path.join(reviewDir,'reviewed-file-manifest.json'));
const observed=require(path.join(reviewDir,'comparison.json'));
const oldPayload=path.join(base,'personalization-payload-s7WLNz','payload');
const deferred = new Set([
 'backend/schema.mysql.sql',
 'backend/migrations/060_app_conversations_conversation_id_index.sql',
 'backend/migrations/061_uploaded_images_and_grants.sql',
 'backend/migrations/062_conversation_owners.sql',
 'backend/scripts/audit-historical-ownership.js',
 'backend/scripts/ownership/README.md',
 'backend/scripts/ownership/backfill-conversation-owners.sql',
 'backend/src/modules/ownership/historical-ownership-audit.js',
 'backend/src/modules/ownership/historical-ownership-audit.test.js',
 'backend/src/modules/conversation-memory/conversation-memory.service.js',
 'backend/src/modules/conversations/service.js',
 'backend/src/modules/conversations/conversation-access.js',
 'backend/src/modules/image-understanding/image-understanding.controller.js',
 'backend/src/modules/image-understanding/image-understanding.service.js',
 'backend/src/modules/uploads/uploads.routes.js',
 'backend/src/modules/uploads/uploads.routes.test.js',
 'backend/src/modules/uploads/image-authorization.service.js',
 'backend/src/modules/uploads/image-sharing.routes.js',
 'backend/src/modules/uploads/uploaded-image-store.js',
 'backend/src/modules/uploads/image-ownership.test.js',
 'backend/src/repositories/ConversationRepository.js',
 'backend/src/repositories/ConversationOwnershipRepository.js',
 'backend/src/repositories/ConversationOwnership.test.js',
 'backend/src/repositories/ImageOwnershipRepository.js',
 'backend/src/repositories/DatabaseClient.js',
 'backend/src/repositories/UserRepository.js',
 'backend/src/repositories/index.js',
 'backend/src/testing/fake-db.js',
 'backend/src/modules/ai/ai.identity-isolation.test.js',
 'docs/image-sharing-api.md'
]);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const normalized=b=>sha(b.includes(0)?b:Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n')));
const dir=fs.mkdtempSync(path.join(base,'no-ownership-release-'));
const tree=path.join(dir,'tree');fs.mkdirSync(tree);
const archive=cp.execFileSync('git',['archive','03421a8187f88615d3ffd318fb098f61ec0e97c3'],{cwd:root,maxBuffer:100*1024*1024});
cp.execFileSync('tar',['-xf','-','-C',tree],{input:archive});
function copy(src,dst){fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(src,dst);}
function walk(d){return fs.readdirSync(d,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(path.join(d,x.name)):[path.join(d,x.name)]);}
for(const f of walk(oldPayload))copy(f,path.join(tree,path.relative(oldPayload,f)));
// Reconcile the local test baseline against the production inventory, without .env or user data.
const unresolved=[];
for(const [p,meta]of Object.entries(observed.hostFiles)){
 const dst=path.join(tree,p);
 if(fs.existsSync(dst)&&normalized(fs.readFileSync(dst))===meta.textSha256)continue;
 const options=[path.join(reviewDir,'production-source',p),path.join(root,p)];
 const src=options.find(f=>fs.existsSync(f)&&normalized(fs.readFileSync(f))===meta.textSha256);
 if(src)copy(src,dst);else unresolved.push(p);
}
const unsafeMissing=unresolved.filter(p=>!observed.remoteOnly.includes(p));
if(unsafeMissing.length)throw Error('Baseline mismatch: '+unsafeMissing.join(', '));
const selected=reviewed.files.filter(f=>!f.path.startsWith('.agents/')&&!f.path.startsWith('.claude/')&&!deferred.has(f.path));
for(const f of selected)copy(path.join(root,f.path),path.join(tree,f.path));
function read(p){return fs.readFileSync(path.join(tree,p),'utf8').replace(/\r\n/g,'\n');}
function write(p,t){fs.writeFileSync(path.join(tree,p),t);}
function replaceOnce(t,a,b){if(t.split(a).length!==2)throw Error('Expected exactly one reviewed anchor: '+a.slice(0,70));return t.replace(a,b);}
// Keep production upload/auth wiring and CSRF. Only add the independent provider-log identity input.
const appPath='backend/src/app.js';
let app=fs.readFileSync(path.join(reviewDir,'production-source',appPath),'utf8').replace(/\r\n/g,'\n');
app=replaceOnce(app,'    uploadedImagesRepository,\n    settingsRepository: repositories.settings,','    uploadedImagesRepository,\n    settingsRepository: repositories.settings,\n    chatProvider: ai.chat.provider,');
write(appPath,app);
// Keep authenticated-principal identity and prompt work, but remove ALL registry/grant enforcement.
const servicePath='backend/src/modules/ai/ai.service.js';
let service=read(servicePath);
service=replaceOnce(service,"const { assertConversationAccess } = require('../conversations/conversation-access');\n",'');
const accessLine='    await assertConversationAccess({ conversationsRepository, userId, conversationId: normalizedConversationId });\n';
if(service.split(accessLine).length!==3)throw Error('Expected two ownership checks');
service=service.split(accessLine).join('');
service=service.replaceAll('uploadedImagesRepository.getByIds(normalizedImageIds, { userId, action: \'use_in_chat\' })','uploadedImagesRepository.getByIds(normalizedImageIds)');
write(servicePath,service);
const controllerPath='backend/src/modules/ai/ai.controller.js';
let controller=read(controllerPath);
controller=replaceOnce(controller,"const { assertConversationAccess } = require('../conversations/conversation-access');\n",'');
const from=controller.indexOf('      // A conversation that belongs to someone else is not found');
const to=controller.indexOf('      if (\n        conversationId &&',from);
if(from<0||to<from)throw Error('Controller ownership boundary changed');
controller=controller.slice(0,from)+controller.slice(to);
controller=controller.replaceAll('uploadedImagesRepository.getByIds(uniqueIds, { userId, action: \'use_in_chat\' })','uploadedImagesRepository.getByIds(uniqueIds)');
controller=controller.replace('  // Sent to an AI provider: use_in_chat on every image, or the whole request fails.\n','');
write(controllerPath,controller);
const defaultsPath='backend/src/modules/settings/defaults.js';
let defaults=read(defaultsPath);
const df=defaults.indexOf('  // Conversations created before the ownership registry exist');
const dt=defaults.indexOf("  'auth.otp.expire_seconds':",df);
if(df<0||dt<df)throw Error('Ownership setting boundary changed');
defaults=defaults.slice(0,df)+defaults.slice(dt);write(defaultsPath,defaults);
const pkgPath='backend/package.json';const pkg=JSON.parse(read(pkgPath));
delete pkg.scripts['test:ownership'];
pkg.scripts.test=pkg.scripts.test.replace(' && npm run test:ownership','');
pkg.scripts['test:prompt']=pkg.scripts['test:prompt'].replace(' src/modules/ai/ai.identity-isolation.test.js','');
write(pkgPath,JSON.stringify(pkg,null,2)+'\n');
const partial=[appPath,servicePath,controllerPath,defaultsPath,pkgPath];
const hashes={};
for(const f of selected){const src=path.join(tree,f.path);hashes[f.path]=sha(fs.readFileSync(src));copy(src,path.join(dir,'payload',f.path));}
// The legacy repositories and memory ownership reader must remain the observed production version.
for(const p of deferred){if(observed.hostFiles[p]&&fs.existsSync(path.join(tree,p))&&normalized(fs.readFileSync(path.join(tree,p)))!==observed.hostFiles[p].textSha256)throw Error('Deferred file differs: '+p);}
for(const p of [appPath,servicePath,controllerPath,'backend/src/repositories/DatabaseClient.js']){
 const s=read(p);
 if(/require\([^\n]*(?:ConversationOwnership|ImageOwnership|image-authorization|uploaded-image-store|image-sharing|conversation-access)/.test(s))throw Error('Unreleased ownership import remains: '+p);
}
const manifest={revision:observed.localCommit,image:observed.containers['chatbot-app'].image,
 files:hashes,host:Object.fromEntries(Object.entries(observed.hostFiles).map(([p,v])=>[p,v.sha256])),
 deferred:[...deferred].sort(),partialFiles:partial,policy:'no ownership migrations, backfill, registry, grants, or legacy access changes'};
fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));
for(const part of ['backend','frontend']){
 const deps=path.join(tree,part,'node_modules');
 if(fs.existsSync(deps))throw Error('Unexpected archived dependencies');
 fs.symlinkSync(path.join(root,part,'node_modules'),deps,'junction');
}
console.log(JSON.stringify({dir,tree,files:selected.length,deferred:deferred.size,partialFiles:partial,manifestSha256:sha(fs.readFileSync(path.join(dir,'manifest.json')))}));
