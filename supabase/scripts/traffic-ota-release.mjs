// Defaults to a local manifest. --apply uploads privately and registers exactly
// this immutable release; it never enrolls or assigns a sensor.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
const {values}=parseArgs({options:{file:{type:'string'},target:{type:'string'},version:{type:'string'},'project-ref':{type:'string',default:'tosyjcgpvmjlwubdarxl'},apply:{type:'boolean',default:false}}});
const caps={radar_node:3145728,radar_connected:3145728,radar_node_cell:3145728,radar_node_sim7080g:3145728,radar_node_esp32_ota:1966080};
if(!values.file||!caps[values.target]||!values.version||values.version.length>63||!/^[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9._-]*$/.test(values.version)||values.version.includes('..'))throw new Error('Use --file <firmware.bin> --target <environment> --version <built-version> [--apply].');
if(values['project-ref']!=='tosyjcgpvmjlwubdarxl')throw new Error('This publisher is restricted to the Transportation project.');
const binary=await readFile(values.file);
if(binary.length<100||binary.length>caps[values.target]||binary[0]!==0xe9||binary.readUInt16LE(12)!==(values.target==='radar_node_esp32_ota'?0:9))throw new Error('Firmware chip/header/slot size mismatch.');
for(const marker of [`CHECKIT_FIRMWARE_VERSION=${values.version}\0`,`CHECKIT_FIRMWARE_TARGET=${values.target}\0`])if(!binary.includes(Buffer.from(marker)))throw new Error('The binary target/version markers do not match the manifest.');
// Refuse server credentials even if a local build was misconfigured.
const strings=binary.toString('latin1');
if(/sb_secret_[A-Za-z0-9_-]{16,}/.test(strings))throw new Error('Server secret key detected in firmware; fix the build before publication.');
for(const token of strings.matchAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)){
 let claims;try{claims=JSON.parse(Buffer.from(token[0].split('.')[1],'base64url').toString());}catch{continue;}
 if(claims.role==='service_role')throw new Error('Service-role JWT detected in firmware; fix the build before publication.');
}
const sha=createHash('sha256').update(binary).digest('hex');
const storagePath=`traffic/radar/${values.target}/${values.version}/firmware.bin`;
const registerSql=`select public.traffic_ota_register_release('${values.target}','${values.version}','${storagePath}','${sha}',${binary.length}) as release_id;`;
const manifest={project:values['project-ref'],target:values.target,version:values.version,storage_path:storagePath,firmware_sha256:sha,byte_size:binary.length,register_sql:registerSql};
if(values.apply){
 const token=process.env.SUPABASE_ACCESS_TOKEN;if(!token)throw new Error('Set SUPABASE_ACCESS_TOKEN locally; never paste it in chat.');
 const api=`https://api.supabase.com/v1/projects/${manifest.project}`;
 async function management(path,options={}){
  const response=await fetch(api+path,{...options,headers:{Authorization:`Bearer ${token}`,...options.headers},signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw new Error(`Management ${path} HTTP ${response.status}`);return response.json();
 }
 const keys=await management('/api-keys?reveal=true');const key=keys.find(k=>k.name==='service_role')?.api_key;
 if(!key)throw new Error('Transportation server key unavailable.');
 const origin=`https://${manifest.project}.supabase.co`,url=origin+'/storage/v1/object/traffic-firmware/'+storagePath;
 const headers={apikey:key,Authorization:`Bearer ${key}`};
 const existing=await management('/database/query/read-only',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:`select id,firmware_sha256,byte_size from public.firmware_releases where firmware_target='${values.target}' and version='${values.version}';`})});
 if(existing.length){
  if(existing[0].firmware_sha256!==sha||existing[0].byte_size!==binary.length)throw new Error('This version is already published with another binary. Build a new version.');
  manifest.release_id=existing[0].id;manifest.already_published=true;
 }else{
  const response=await fetch(url,{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream','x-upsert':'false'},body:binary,signal:AbortSignal.timeout(60000)});
  if(!response.ok){
   // Resume an interrupted publication only when the object is byte-identical.
   const old=await fetch(url,{headers,signal:AbortSignal.timeout(60000)});
   if(!old.ok||createHash('sha256').update(Buffer.from(await old.arrayBuffer())).digest('hex')!==sha)throw new Error(`Private upload HTTP ${response.status}; an existing version will never be overwritten.`);
  }
  const result=await management('/database/query',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:registerSql})});
  manifest.release_id=result[0]?.release_id;if(!manifest.release_id)throw new Error('Release registration did not return an ID.');
 }
 manifest.applied=true;
}
console.log(JSON.stringify(manifest,null,2));
