const targets = new Set(['radar_node','radar_connected','radar_node_cell','radar_node_sim7080g','radar_node_esp32_ota']);
const sensorPattern = /^[A-Za-z0-9_-]{1,47}$/;
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9._-]{0,50}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class ApiError extends Error { constructor(status, code) { super(code); this.status=status; } }
function reply(status,body) {
  const text=JSON.stringify(body);
  return new Response(text,{status,headers:{'Content-Type':'application/json','Content-Length':String(new TextEncoder().encode(text).length),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
async function body(request) {
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new ApiError(415,'json_required');
  const reader=request.body?.getReader();if(!reader)throw new ApiError(400,'invalid_body');
  const chunks=[];let length=0;
  for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>4096){await reader.cancel();throw new ApiError(413,'body_too_large');}chunks.push(value);}
  const buffer=new Uint8Array(length);let offset=0;for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length;}
  let result;try{result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));}catch{throw new ApiError(400,'invalid_json');}
  if(!result||Array.isArray(result)||typeof result!=='object')throw new ApiError(400,'invalid_body');return result;
}
function fields(value,allowed) {if(Object.keys(value).some(key=>!allowed.includes(key)))throw new ApiError(400,'unknown_field');}
export async function sha256(text) {return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');}
function key() {const bytes=crypto.getRandomValues(new Uint8Array(32));return 'ckd_'+btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');}
export function createHandler(store) {
  return async request=>{
    try {
      const pathname=new URL(request.url).pathname;
      const route=pathname.replace(/^\/(?:functions\/v1\/)?traffic-device-api(?=\/|$)/,'');
      if(request.method==='GET'&&route==='/health')return reply(200,{ok:true,service:'traffic-ota',protocol:1});
      if(!((request.method==='POST'&&['/v1/devices/enroll','/v1/ota/status'].includes(route))||(request.method==='GET'&&route==='/v1/ota')))return reply(404,{error:'not_found'});
      const ip=(request.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim().slice(0,128);
      if(!await store.rate(await sha256('ip:'+ip)))throw new ApiError(429,'rate_limited');
      const target=request.headers.get('x-firmware-target');
      if(!targets.has(target))throw new ApiError(400,'invalid_target');
      if(route==='/v1/devices/enroll') {
        const value=await body(request);fields(value,['radar_id','firmware_target','firmware_version']);
        if(typeof value.radar_id!=='string'||!sensorPattern.test(value.radar_id||'')||value.firmware_target!==target||typeof value.firmware_version!=='string'||value.firmware_version.length>63||!versionPattern.test(value.firmware_version))throw new ApiError(400,'invalid_enrollment');
        const deviceKey=key();
        const accepted=await store.claim({p_sensor_id:value.radar_id,p_target:target,p_hash:await sha256(deviceKey),p_prefix:deviceKey.slice(0,8),p_version:value.firmware_version});
        if(!accepted)throw new ApiError(403,'enrollment_closed');
        return reply(201,{radar_id:value.radar_id,device_key:deviceKey});
      }
      const sensor=request.headers.get('x-device-id');
      const match=/^Bearer (ckd_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'');
      if(!sensorPattern.test(sensor||'')||!match)throw new ApiError(401,'unauthorized');
      const auth={p_sensor_id:sensor,p_target:target,p_hash:await sha256(match[1])};
      if(!await store.rate(await sha256('device:'+auth.p_hash)))throw new ApiError(429,'rate_limited');
      if(route==='/v1/ota') {
        const command=await store.command(auth);
        const path=command.storage_path;delete command.storage_path;
        command.firmware_url=null;
        if(command.found&&command.ota_enabled&&command.ota_pending) {
          if(command.firmware_target!==target||typeof path!=='string'||!path.startsWith(`traffic/radar/${target}/`)||!/^[0-9a-f]{64}$/.test(command.firmware_sha256||''))throw new ApiError(503,'release_unavailable');
          command.firmware_url=await store.sign(path);
        }
        return reply(200,command);
      }
      const value=await body(request);fields(value,['status','error','current_version','clear_pending','assignment_id']);
      if(!uuidPattern.test(value.assignment_id||'')||!['success','failed','expired'].includes(value.status)||typeof value.clear_pending!=='boolean'||typeof value.error!=='string'||value.error.length>300)throw new ApiError(400,'invalid_status');
      if(value.status==='success') {
        if(!value.clear_pending||typeof value.current_version!=='string'||value.current_version.length>63||!versionPattern.test(value.current_version))throw new ApiError(400,'invalid_success');
      } else if(value.clear_pending||value.current_version!==undefined)throw new ApiError(400,'invalid_status');
      const accepted=await store.status({...auth,p_assignment_id:value.assignment_id,p_status:value.status,p_error:value.error,p_current_version:value.current_version??null,p_clear_pending:value.clear_pending});
      if(!accepted)throw new ApiError(409,'assignment_changed');
      return reply(200,{ok:true});
    } catch(error) {
      if(error instanceof ApiError)return reply(error.status,{error:error.message});
      // Never log bearer keys, bodies, signed URLs or Supabase credentials.
      return reply(503,{error:'service_unavailable'});
    }
  };
}

export function createStore({url,serviceKey,request=fetch}) {
  if(!url?.startsWith('https://')||!serviceKey)throw new Error('Missing server configuration');
  const headers={apikey:serviceKey,'Content-Type':'application/json'};
  if(serviceKey.startsWith('eyJ'))headers.Authorization=`Bearer ${serviceKey}`;
  async function rpc(name,parameters) {
    const response=await request(`${url}/rest/v1/rpc/${name}`,{method:'POST',headers,body:JSON.stringify(parameters),signal:AbortSignal.timeout(15000)});
    if(!response.ok){const data=await response.json().catch(()=>({}));if(data.code==='42501')throw new ApiError(401,'unauthorized');throw new ApiError(503,'database_unavailable');}
    return response.json();
  }
  return {
    rate:p_hash=>rpc('traffic_ota_device_rate',{p_hash}),
    claim:value=>rpc('traffic_ota_device_claim',value),
    command:value=>rpc('traffic_ota_device_command',value),
    status:value=>rpc('traffic_ota_device_status',value),
    async sign(path) {
      const object=path.split('/').map(encodeURIComponent).join('/');
      const response=await request(`${url}/storage/v1/object/sign/traffic-firmware/${object}`,{method:'POST',headers,body:JSON.stringify({expiresIn:3600}),signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new ApiError(503,'release_unavailable');
      const data=await response.json();
      const signed=data.signedURL??data.signedUrl;
      if(typeof signed!=='string')throw new ApiError(503,'release_unavailable');
      const result=new URL(signed.startsWith('/object/')?`${url}/storage/v1${signed}`:signed,url);
      if(result.origin!==new URL(url).origin||result.pathname!==`/storage/v1/object/sign/traffic-firmware/${path}`)throw new ApiError(503,'release_unavailable');
      return result.href;
    }
  };
}
