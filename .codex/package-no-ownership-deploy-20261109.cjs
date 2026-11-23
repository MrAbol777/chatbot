const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=__dirname,dir=path.join(base,'no-ownership-release-UzVMIT');
const manifest=require(path.join(dir,'manifest.json'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
if(Object.keys(manifest.files).length!==63)throw Error('Unexpected approved subset');
for(const [p,h]of Object.entries(manifest.files))if(sha(fs.readFileSync(path.join(dir,'payload',p)))!==h)throw Error('Payload drift: '+p);
fs.copyFileSync(path.join(base,'ownership-payload-UNN0ZT','common.py'),path.join(dir,'common.py'));
fs.copyFileSync(path.join(base,'deploy-no-ownership-20261109.py'),path.join(dir,'release.py'));
console.log(JSON.stringify({dir,files:63,manifestSha256:sha(fs.readFileSync(path.join(dir,'manifest.json'))),migrations:0,ownershipChanges:false}));
