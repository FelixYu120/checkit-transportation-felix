import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler,createStore,sha256,ApiError} from './handler.mjs';
const target='radar_node_sim7080g',deviceKey='ckd_'+'a'.repeat(43),assignment='00000000-0000-0000-0000-000000000001';
function setup(overrides={}){
 const calls=[];
 const store={rate:async()=>true,claim:async value=>{calls.push(['claim',value]);return true;},command:async value=>{calls.push(['command',value]);return {found:true,ota_enabled:true,ota_pending:true,assignment_id:assignment,desired_version:'3.2.0',firmware_version:'3.2.0',firmware_target:target,firmware_sha256:'a'.repeat(64),storage_path:`traffic/radar/${target}/3.2.0/firmware.bin`};},sign:async path=>{calls.push(['sign',path]);return `https://project.supabase.co/storage/v1/object/sign/traffic-firmware/${path}?token=signed`;},status:async value=>{calls.push(['status',value]);return true;},...overrides};
 return {handler:createHandler(store),calls};
}
function req(path,body,authenticated=true,headers={}){
 return new Request('https://project.supabase.co/functions/v1/traffic-device-api'+path,{method:body===undefined?'GET':'POST',headers:{'x-firmware-target':target,...(authenticated?{'x-device-id':'test',authorization:`Bearer ${deviceKey}`} : {}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
}
const enrollment={radar_id:'test',firmware_target:target,firmware_version:'3.1.5-led-pulse'};
const success={assignment_id:assignment,status:'success',error:'',current_version:'3.2.0',clear_pending:true};
test('public health exposes no device data',async()=>{const {handler,calls}=setup();const r=await handler(req('/health'));assert.equal(r.status,200);assert.equal(calls.length,0);});
test('one-window enrollment returns a new key and sends only its hash to SQL',async()=>{
 const {handler,calls}=setup();const response=await handler(req('/v1/devices/enroll',enrollment,false));assert.equal(response.status,201);const data=await response.json();assert.match(data.device_key,/^ckd_[A-Za-z0-9_-]{43}$/);assert.equal(calls[0][1].p_hash,await sha256(data.device_key));assert(!JSON.stringify(calls).includes(data.device_key));assert.equal(response.headers.get('cache-control'),'no-store');
});
test('closed, raced and unknown enrollments have the same response',async()=>{const {handler}=setup({claim:async()=>false});const r=await handler(req('/v1/devices/enroll',enrollment,false));assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'enrollment_closed'});});
test('enrollment fields and target are validated',async()=>{for(const value of [{...enrollment,radar_id:['test']},{...enrollment,firmware_target:'radar_node_cell'},{...enrollment,service_role:'forged'},{...enrollment,firmware_version:'bad'}]){const {handler,calls}=setup();assert.equal((await handler(req('/v1/devices/enroll',value,false))).status,400);assert.equal(calls.length,0);}});
test('large bodies, invalid JSON, wrong MIME and unknown routes are rejected',async()=>{
 const {handler}=setup();assert.equal((await handler(req('/v1/devices/enroll',{...enrollment,extra:'a'.repeat(5000)},false))).status,413);
 assert.equal((await handler(new Request('https://host/v1/devices/enroll',{method:'POST',headers:{'x-firmware-target':target,'content-type':'application/json'},body:'broken'}))).status,400);
 assert.equal((await handler(req('/v1/devices/enroll',enrollment,false,{'content-type':'text/plain'}))).status,415);
 assert.equal((await handler(req('/unrecognized'))).status,404);
});
test('API checks custom device credentials before reaching command RPC',async()=>{const {handler,calls}=setup();for(const auth of ['', 'Bearer public-key', 'Bearer sb_secret_fake'])assert.equal((await handler(req('/v1/ota',undefined,true,{authorization:auth}))).status,401);assert.equal(calls.length,0);});
test('expired/revoked/foreign device credentials are rejected by SQL and no object is signed',async()=>{const {handler,calls}=setup({command:async()=>{throw new ApiError(401,'unauthorized');}});assert.equal((await handler(req('/v1/ota'))).status,401);assert.equal(calls.length,0);});
test('assigned command issues a private signed URL and omits storage internals',async()=>{const {handler,calls}=setup();const r=await handler(req('/v1/ota'));assert.equal(r.status,200);const command=await r.json();assert.match(command.firmware_url,/\/object\/sign\/traffic-firmware\//);assert(!('storage_path'in command));assert.equal(command.assignment_id,assignment);assert.equal(calls[0][1].p_hash,await sha256(deviceKey));assert(!JSON.stringify(command).includes(deviceKey));});
test('idle/no-command states never issue firmware links',async()=>{for(const command of [{found:false},{found:true,ota_enabled:false,ota_pending:true}]){const {handler,calls}=setup({command:async()=>command});assert.equal((await handler(req('/v1/ota'))).status,200);assert.equal(calls.length,0);}});
test('wrong target or missing digest fails closed before signing',async()=>{const {handler,calls}=setup({command:async()=>({found:true,ota_enabled:true,ota_pending:true,firmware_target:'radar_node_cell'})});assert.equal((await handler(req('/v1/ota'))).status,503);assert.equal(calls.length,0);});
test('status includes expected assignment and correct running version',async()=>{const {handler,calls}=setup();assert.equal((await handler(req('/v1/ota/status',success))).status,200);assert.equal(calls[0][1].p_assignment_id,assignment);assert.equal(calls[0][1].p_current_version,'3.2.0');assert.equal(calls[0][1].p_clear_pending,true);});
test('stale assignment cannot be acknowledged',async()=>{const {handler}=setup({status:async()=>false});assert.equal((await handler(req('/v1/ota/status',success))).status,409);});
test('malformed success, false clearing, excessive errors and state overrides are rejected',async()=>{for(const value of [{...success,assignment_id:'bad'},{...success,clear_pending:false},{...success,status:'failed'},{...success,error:'a'.repeat(301)},{...success,desired_version:'forged'}]){const {handler,calls}=setup();assert.equal((await handler(req('/v1/ota/status',value))).status,400);assert.equal(calls.length,0);}});
test('failure reports do not clear pending or change current version',async()=>{const {handler,calls}=setup();assert.equal((await handler(req('/v1/ota/status',{assignment_id:assignment,status:'failed',error:'interrupted',clear_pending:false}))).status,200);assert.equal(calls[0][1].p_current_version,null);assert.equal(calls[0][1].p_clear_pending,false);});
test('rate limiting and backend failures never leak credentials/errors',async()=>{
 let {handler}=setup({rate:async()=>false});assert.equal((await handler(req('/v1/ota'))).status,429);
 ({handler}=setup({command:async()=>{throw new Error(deviceKey);}}));const r=await handler(req('/v1/ota'));assert.equal(r.status,503);assert(!JSON.stringify(await r.json()).includes(deviceKey));
});
test('production store keeps the service key on internal requests, signs only its configured origin',async()=>{
 const requests=[];const store=createStore({url:'https://project.supabase.co',serviceKey:'server-only-key',request:async(url,options)=>{requests.push({url,options});return Response.json({signedURL:'/object/sign/traffic-firmware/traffic/radar/radar_node_sim7080g/3.2.0/firmware.bin?token=temporary'});}});
 assert.match(await store.sign(`traffic/radar/${target}/3.2.0/firmware.bin`),/^https:\/\/project.supabase.co\/storage\/v1\/object\/sign\//);
 assert.equal(requests[0].options.headers.apikey,'server-only-key');assert.equal(JSON.parse(requests[0].options.body).expiresIn,3600);
 const bad=createStore({url:'https://project.supabase.co',serviceKey:'server-only-key',request:async()=>Response.json({signedURL:'https://evil.test/firmware.bin'})});await assert.rejects(()=>bad.sign('traffic/radar/a.bin'));
});
