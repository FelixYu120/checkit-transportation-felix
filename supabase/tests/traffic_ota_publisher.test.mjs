import test from 'node:test';import assert from 'node:assert/strict';import{mkdtemp,writeFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';
const publisher=new URL('../scripts/traffic-ota-release.mjs',import.meta.url);
async function run(extra='',chip=9,target='radar_node_sim7080g'){
 const folder=await mkdtemp(join(tmpdir(),'traffic-ota-publisher-'));try{
 const header=Buffer.alloc(32);header[0]=0xe9;header.writeUInt16LE(chip,12);
 const bytes=Buffer.concat([header,Buffer.from('CHECKIT_FIRMWARE_VERSION=3.2.0\0CHECKIT_FIRMWARE_TARGET=radar_node_sim7080g\0'+extra),Buffer.alloc(100)]);
 const file=join(folder,'firmware.bin');await writeFile(file,bytes);
 return spawnSync(process.execPath,[publisher.pathname,'--file',file,'--target',target,'--version','3.2.0'],{encoding:'utf8'});
 }finally{await rm(folder,{recursive:true,force:true});}
}
test('dry-run validates a built binary and returns only its publication manifest',async()=>{const result=await run();assert.equal(result.status,0);const data=JSON.parse(result.stdout);assert.equal(data.target,'radar_node_sim7080g');assert.match(data.firmware_sha256,/^[0-9a-f]{64}$/);assert(!data.applied);});
test('wrong chip and build target are rejected',async()=>{assert.notEqual((await run('',0)).status,0);assert.notEqual((await run('',9,'radar_node_cell')).status,0);});
test('server secret keys cannot be published',async()=>{assert.notEqual((await run('sb_secret_'+'a'.repeat(40))).status,0);});
test('service-role JWTs cannot be published',async()=>{const token=Buffer.from('{"alg":"HS256"}').toString('base64url')+'.'+Buffer.from('{"role":"service_role"}').toString('base64url')+'.signature';assert.notEqual((await run(token)).status,0);});
