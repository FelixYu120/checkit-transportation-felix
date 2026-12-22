import test,{afterEach}from'node:test';
import assert from'node:assert/strict';
process.env.SUPABASE_URL='https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-role-key';
process.env.APP_PUBLIC_URL='https://transportation.example';
const {default:rawHandler}=await import('../api/team/invite.js');
const originalFetch=global.fetch;
let state;
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{global.fetch=originalFetch;});
function setup(options={}) {
  state={role:'admin',institute:'ucsd',target:null,confirmed:false,completed:false,requests:[],...options};
  global.fetch=async(input,options={})=>{
    const url=new URL(input);const path=url.pathname;
    const body=options.body?JSON.parse(options.body):null;
    state.requests.push({url,path,body,options});
    if(path==='/rest/v1/rpc/portal_account_ready') { assert.equal(options.headers.Authorization,'Bearer caller-token'); return state.mfaError?json({message:'Authenticator verification required.'},403):json(state.ready === undefined ? true : state.ready); }
    if(path==='/rest/v1/rpc/team_permission_status') {
      assert.equal(options.headers.Authorization,'Bearer caller-token');
      if(state.permissionError) return json({code:'PGRST202',message:'Missing setup'},404);
      return json({invite_users_version:state.permissionVersion??1,access_version:2,profile_id:state.permissionUser||'verified-actor',role:state.role,permissions:state.permissions||(['admin','checkit_admin'].includes(state.role)?['team.users.invite']:[])});
    }
    if(path==='/auth/v1/user') {
      assert.equal(options.headers.Authorization,'Bearer caller-token');
      return json({id:'verified-actor'});
    }
    if(path==='/rest/v1/rpc/find_invite_profile_by_email'||(path==='/rest/v1/profile'&&url.searchParams.has('email'))) return json(state.target?[state.target]:[]);
    if(path==='/rest/v1/profile'&&(!options.method||options.method==='GET')) return json([{id:'verified-actor',role:state.role,assigned_institute:state.institute}]);
    if(path==='/rest/v1/rpc/reserve_team_invitation') {
      assert.equal(options.headers.Authorization,'Bearer caller-token');
      if(state.reserveDenied) return json({code:'42501',message:'Invitation exceeds your authority.'},403);
      return state.quotaError ? json({code:'P0429',message:'Invite limit reached.'},400) : json(state.missingReservation ? null : {id:'reservation-id',...(state.customRoleId?{custom_role_id:state.customRoleId,role:'field_operator'}:{})});
    }
    if(path==='/rest/v1/rpc/authorize_invitation_delivery') {
      assert.equal(body.actor_profile_id,'verified-actor');
      assert.equal(body.invitation_plan_id,'reservation-id');
      return json({setup_required:Boolean(body.target_profile_id)&&!state.completed,delivery_started_at:'2026-11-23T00:00:00Z'});
    }
    if(path.startsWith('/auth/v1/admin/users/')) return json({id:state.target.id,email:state.mismatchedAuth?'other@example.test':state.target.email,email_confirmed_at:state.confirmed?'2026-11-22T00:00:00Z':null});
    if(path==='/auth/v1/invite'||path==='/auth/v1/otp') {
      assert.equal(options.headers.Authorization,'Bearer test-service-role-key');
      if(state.mailError)return json({message:'Email delivery failed.'},502);
      if(state.mailFailure)return json({code:state.mailFailure.code,message:'Provider rejected delivery.'},state.mailFailure.status);
      if(state.duplicate)return json({message:'A user with this email address has already been registered'},422);
      return json(state.missingIdentity?{}:{id:state.target?.id||'fresh-account',email:body.email});
    }
    if(path==='/rest/v1/profile'&&options.method==='POST') return json(state.profileError?[]:body);
    if(path==='/rest/v1/rpc/record_invitation_delivery') {
      assert.equal(options.headers.Authorization,'Bearer test-service-role-key');
      assert.equal(body.actor_profile_id,'verified-actor');
      assert.equal(body.delivery_started_at,'2026-11-23T00:00:00Z');
      return state.recordError?json({message:'Delivery could not be recorded.'},503):json({setup_required:true});
    }
    throw new Error(`Unexpected request ${options.method||'GET'} ${path}`);
  };
}
async function invoke(body={email:'new@example.test',role:'admin'},token='caller-token', handler=rawHandler) {
  const res={headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(payload){this.payload=payload;return this;},end(){return this;}};
  await handler({method:'POST',headers:token?{authorization:`Bearer ${token}`}:{},body},res);
  return res;
}
const writes=()=>state.requests.filter(r=>['POST','PATCH','DELETE'].includes(r.options.method)&&!r.path.startsWith('/rest/v1/rpc/authorize')&&r.path!=='/rest/v1/rpc/team_permission_status'&&r.path!=='/rest/v1/rpc/portal_account_ready'&&r.path!=='/rest/v1/rpc/reserve_team_invitation');
const emails=()=>state.requests.filter(r=>['/auth/v1/invite','/auth/v1/otp'].includes(r.path));

test('invites require a verified authenticated administrator',async()=>{
  setup();assert.equal((await invoke(undefined,'')).statusCode,401);assert.equal(state.requests.length,0);
  setup({role:'viewer'});assert.equal((await invoke()).statusCode,403);assert.equal(writes().length,0);
});
for(const role of ['admin'])test(`an institution administrator can invite ${role} with a fresh identity`,async()=>{
  setup();const res=await invoke({email:' NEW@Example.Test ',role,assigned_institute:'other'});
  assert.equal(res.statusCode,200);assert.equal(res.payload.ok,true);assert.equal(res.payload.email,'new@example.test');
  const sent=emails()[0];assert.equal(new URL(sent.url).searchParams.get('redirect_to'),process.env.APP_PUBLIC_URL+'/signup');
  assert.equal(sent.body.data.assigned_institute,'ucsd');assert.equal(sent.body.data.role,role);
  const stored=state.requests.find(r=>r.path==='/rest/v1/profile'&&r.options.method==='POST');
  assert.equal(stored.body[0].id,'fresh-account');assert.equal(stored.body[0].role,role);
  assert.equal(state.requests.at(-1).path,'/rest/v1/rpc/record_invitation_delivery');
});
for(const role of ['viewer','field_operator','checkit_admin','checkit_field_operator'])test(`institution administrators cannot grant ${role}`,async()=>{
  setup();assert.equal((await invoke({email:'new@example.test',role})).statusCode,403);assert.equal(writes().length,0);
});
for(const role of ['admin','checkit_admin'])test(`system administrators can grant ${role}`,async()=>{
  setup({role:'checkit_admin'});assert.equal((await invoke({email:'new@example.test',role})).statusCode,200);
});
for(const confirmed of [false,true])test(`unfinished ${confirmed?'confirmed':'unconfirmed'} invitations resend to signup without changing roles`,async()=>{
  setup({confirmed,target:{id:'pending-account',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}});
  const res=await invoke({email:'new@example.test',role:'admin'});
  assert.equal(res.statusCode,200);assert.equal(res.payload.role,'admin');
  assert.equal(emails()[0].path,confirmed?'/auth/v1/otp':'/auth/v1/invite');
  assert.equal(emails()[0].url.searchParams.get('redirect_to'),process.env.APP_PUBLIC_URL+'/signup');
  assert.equal(state.requests.some(r=>r.path==='/rest/v1/profile'&&r.options.method==='POST'),false);
});
test('completed active accounts cannot receive sign-in links or have passwords reset by Invite',async()=>{
  setup({confirmed:true,completed:true,target:{id:'existing',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}});
  const res=await invoke();assert.equal(res.statusCode,409);assert.equal(emails().length,0);assert.equal(writes().length,0);
});
test('a detached removed account is never silently restored',async()=>{
  setup({target:{id:'removed',email:'new@example.test',role:'admin',assigned_institute:null}});
  assert.equal((await invoke()).statusCode,409);assert.equal(writes().length,0);
});
test('an orphaned Auth identity is never reused for a new invitation',async()=>{
  setup({duplicate:true});const res=await invoke();assert.equal(res.statusCode,409);
  assert.equal(state.requests.some(r=>r.path==='/auth/v1/admin/users'),false);
  assert.equal(state.requests.some(r=>r.path==='/rest/v1/profile'&&r.options.method==='POST'),false);
});
test('a removed email with no remaining account receives a fresh identity',async()=>{
  setup();assert.equal((await invoke({email:'removed@example.test',role:'admin'})).statusCode,200);
  assert.equal(state.requests.find(r=>r.path==='/rest/v1/profile'&&r.options.method==='POST').body[0].id,'fresh-account');
});
test('cross-institution accounts and mismatched Auth identities are rejected before mail',async()=>{
  setup({target:{id:'other',email:'new@example.test',role:'admin',assigned_institute:'other'}});
  assert.equal((await invoke()).statusCode,409);assert.equal(emails().length,0);
  setup({mismatchedAuth:true,target:{id:'existing',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}});
  assert.equal((await invoke()).statusCode,409);assert.equal(emails().length,0);
});
for(const failure of ['mailError','missingIdentity','profileError','recordError'])test(`${failure} cannot report a successful invitation`,async()=>{
  setup({[failure]:true});const res=await invoke();assert.ok(res.statusCode>=400);assert.notEqual(res.payload?.ok,true);
  if(failure!=='recordError')assert.equal(state.requests.some(r=>r.path==='/rest/v1/rpc/record_invitation_delivery'),false);
});
test('invalid email and unsupported roles do not send mail',async()=>{
  setup();assert.equal((await invoke({email:'invalid',role:'viewer'})).statusCode,400);assert.equal(emails().length,0);
  setup();assert.equal((await invoke({email:'new@example.test',role:'owner'})).statusCode,403);assert.equal(emails().length,0);
});

for (const pending of [false, true]) {
  for (const failure of [
    { code: 'over_email_send_rate_limit', status: 429, responseStatus: 429, message: 'Invite email limit reached. Try again later.' },
    { code: 'email_address_not_authorized', status: 400, responseStatus: 503, message: 'Invite email sending is not configured.' },
  ]) test(`${pending ? 'resending' : 'sending'} an invite exposes a concise ${failure.code} error without recording success`, async () => {
    setup({ mailFailure: failure, ...(pending ? { confirmed: true, target: { id: 'pending-user', email: 'new@example.test', role: 'admin', assigned_institute: 'ucsd' } } : {}) });
    const result = await invoke();
    assert.equal(result.statusCode, failure.responseStatus);
    assert.equal(result.payload.error, failure.message);
    assert.notEqual(result.payload.ok, true);
    assert.equal(emails().length, 1);
    assert.equal(state.requests.some(request => request.path === '/rest/v1/rpc/record_invitation_delivery'), false);
  });
}

for(const publicUrl of ['https://custom.example', ' https://custom.example/old/login/ '])test(`invitation callback uses the public origin even with an old configured path: ${publicUrl}`,async()=>{
  const previous=process.env.APP_PUBLIC_URL;
  try {
    process.env.APP_PUBLIC_URL=publicUrl;
    const module=await import('../api/team/invite.js'+'?emailFlow='+encodeURIComponent(publicUrl));
    const handler=module.default;
    setup();const result=await invoke(undefined,'caller-token',handler);
    assert.equal(result.statusCode,200);
    assert.equal(emails()[0].url.searchParams.get('redirect_to'),'https://custom.example/signup');
  } finally {process.env.APP_PUBLIC_URL=previous;}
});

for(const [method,status] of [['OPTIONS',204],['GET',405],['HEAD',405]])test(`${method} cannot send an invitation`,async()=>{
  setup();const res={setHeader(){},status(code){this.statusCode=code;return this;},json(){return this;},end(){return this;}};
  await rawHandler({method,headers:{},body:{}},res);
  assert.equal(res.statusCode,status);assert.equal(state.requests.length,0);
});


test('system administrators can resend unfinished invitations across institutions without changing membership',async()=>{
  setup({role:'checkit_admin',confirmed:true,target:{id:'pending-other',email:'new@example.test',role:'field_operator',assigned_institute:'other'}});
  const res=await invoke({email:'new@example.test',role:'viewer'});
  assert.equal(res.statusCode,200);assert.equal(res.payload.role,'field_operator');
  assert.equal(emails()[0].path,'/auth/v1/otp');
  assert.equal(state.requests.some(r=>r.path==='/rest/v1/profile'&&r.options.method==='POST'),false);
});

test('delivery authorization failures stop resend before any email',async()=>{
  setup({target:{id:'no-longer-pending',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}});
  const baseFetch=global.fetch;
  global.fetch=async(input,options)=>{
    if(new URL(input).pathname==='/rest/v1/rpc/authorize_invitation_delivery'&&JSON.parse(options.body).target_profile_id) {
      return json({message:'User already has an account.'},409);
    }
    return baseFetch(input,options);
  };
  const res=await invoke();assert.equal(res.statusCode,409);assert.equal(emails().length,0);assert.equal(writes().length,0);
});


test('a password-only MFA-required session cannot send an invitation',async()=>{
 setup({mfaError:true});const res=await invoke();assert.equal(res.statusCode,403);assert.equal(emails().length,0);assert.equal(writes().length,0);
});

for (const ready of [false, null, {}, 'true']) test(`incomplete sign-in ${JSON.stringify(ready)} cannot send invitations`, async()=>{
 setup({ready}); const res=await invoke();
 assert.equal(res.statusCode,403); assert.equal(emails().length,0); assert.equal(writes().length,0);
});

test('shared invitation budget rejects sends and resends before email delivery',async()=>{
  for(const pending of [false,true]) {
    setup({quotaError:true,...(pending?{target:{id:'pending',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}}:{})});
    const result=await invoke();assert.equal(result.statusCode,429);assert.equal(result.headers['Retry-After'],'60');assert.equal(emails().length,0);
  }
});
test('new scoped invitations use a database-validated plan before creating the login',async()=>{
  setup({role:'checkit_admin'});const result=await invoke({email:'new@example.test',role:'admin',access_mode:'selected',locations:[{kind:'campus',id:'library'}],groups:['Library']});
  assert.equal(result.statusCode,200);
  const reservation=state.requests.find(request=>request.path==='/rest/v1/rpc/reserve_team_invitation');
  assert.equal(reservation.body.access_mode,'selected');assert.deepEqual(reservation.body.groups,['Library']);
  assert.equal(emails()[0].body.data.team_invitation_plan,'reservation-id');
  assert.ok(state.requests.indexOf(reservation)<state.requests.indexOf(emails()[0]));
});

test('a missing reservation confirmation never permits new mail or a resend',async()=>{
  for(const pending of [false,true]) {
    setup({missingReservation:true,...(pending?{target:{id:'pending',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}}:{})});
    const result=await invoke();assert.equal(result.statusCode,503);assert.equal(emails().length,0);
  }
});
test('oversized invitation bodies are rejected before any email',async()=>{
  setup();const result=await invoke({email:'new@example.test',role:'viewer',groups:['x'.repeat(40000)]});
  assert.equal(result.statusCode,413);assert.equal(emails().length,0);
});

test('raw malformed and oversized streamed invitation bodies are bounded before provider calls',async()=>{
  setup();assert.equal((await invoke('not-json')).statusCode,400);assert.equal(state.requests.length,0);
  const res={setHeader(){},status(code){this.statusCode=code;return this;},json(payload){this.payload=payload;return this;},end(){return this;}};
  await rawHandler({method:'POST',headers:{authorization:'Bearer caller-token'},async *[Symbol.asyncIterator](){yield Buffer.alloc(20000,'x');yield Buffer.alloc(20000,'x');}},res);
  assert.equal(res.statusCode,413);assert.equal(state.requests.length,0);assert.equal(emails().length,0);
});

test('custom invitations require the database to confirm the exact institution role before mail',async()=>{
 const id='70000000-0000-0000-0000-000000000001';
 setup({role:'checkit_admin',customRoleId:id});
 const result=await invoke({email:'custom@example.test',role:'field_operator',custom_role_id:id});
 assert.equal(result.statusCode,200);
 const reservation=state.requests.find(request=>request.path==='/rest/v1/rpc/reserve_team_invitation');
 assert.equal(reservation.body.custom_role_id,id);
 const email=state.requests.find(request=>request.path==='/auth/v1/invite');
 assert.equal(email.body.data.role,'field_operator');
 setup({role:'checkit_admin',customRoleId:'70000000-0000-0000-0000-000000000002'});
 const denied=await invoke({email:'custom@example.test',role:'field_operator',custom_role_id:id});
 assert.equal(denied.statusCode,503); assert.equal(emails().length,0);
});
test('custom invitations reject a forged admin level or malformed role ID before delivery',async()=>{
 for(const body of [
  {email:'custom@example.test',role:'checkit_admin',custom_role_id:'70000000-0000-0000-0000-000000000001'},
  {email:'custom@example.test',role:'field_operator',custom_role_id:'bad-role'},
 ]){
  setup();const result=await invoke(body);assert.equal(result.statusCode,400);assert.equal(emails().length,0);
 }
});

test('regular admins cannot select a custom role and omitted invite roles default to Admin',async()=>{
 setup();const denied=await invoke({email:'custom@example.test',role:'field_operator',custom_role_id:'70000000-0000-0000-0000-000000000001'});
 assert.equal(denied.statusCode,403);assert.equal(emails().length,0);
 setup();const sent=await invoke({email:'default@example.test'});assert.equal(sent.statusCode,200);
 assert.equal(emails()[0].body.data.role,'admin');
});

for (const role of ['viewer','field_operator','admin','checkit_admin']) test(`Invite users permission is required even for ${role}`, async () => {
  setup({role,permissions:[]});
  const result=await invoke();
  assert.equal(result.statusCode,403);
  assert.equal(emails().length,0);
  assert.equal(state.requests.some(request=>request.path==='/rest/v1/rpc/reserve_team_invitation'),false);
});
test('an invitation delegate uses a reusable role and current server authority',async()=>{
  const roleId='70000000-0000-0000-0000-000000000001';
  setup({role:'field_operator',permissions:['analytics.read','team.users.invite'],customRoleId:roleId});
  const result=await invoke({email:'new@example.test',role:'field_operator',custom_role_id:roleId,assigned_institute:'foreign'});
  assert.equal(result.statusCode,200);
  assert.equal(emails()[0].body.data.assigned_institute,'ucsd');
});
test('delegated invitations cannot promote to protected levels or bypass a denied reservation',async()=>{
  for(const role of ['admin','checkit_admin']) {
    setup({role:'field_operator',permissions:['team.users.invite']});
    assert.equal((await invoke({email:'new@example.test',role})).statusCode,403);
    assert.equal(emails().length,0);
  }
  const roleId='70000000-0000-0000-0000-000000000001';
  setup({role:'field_operator',permissions:['team.users.invite'],customRoleId:roleId,reserveDenied:true});
  assert.equal((await invoke({email:'new@example.test',role:'field_operator',custom_role_id:roleId})).statusCode,403);
  assert.equal(emails().length,0);
});
for (const settings of [{permissionVersion:0},{permissionUser:'another-user'},{permissionError:true}]) test(`invitation permission setup fails closed: ${JSON.stringify(settings)}`,async()=>{
  setup(settings);assert.equal((await invoke()).statusCode,503);assert.equal(emails().length,0);
});

test('system admin invitations reject an existing lower-role member before reservation or email', async () => {
  setup({role:'checkit_admin',target:{id:'existing',email:'new@example.test',role:'admin',assigned_institute:'ucsd'}});
  const result=await invoke({email:'new@example.test',role:'checkit_admin',assigned_institute:'ucsd'});
  assert.equal(result.statusCode,409);
  assert.match(result.payload.error,/member profile/);
  assert.equal(emails().length,0);
  assert.equal(state.requests.filter(request=>request.path==='/rest/v1/rpc/reserve_team_invitation').length,0);
});

test('new-member-only invitations reject existing accounts before reservation or email',async()=>{
 setup({role:'checkit_admin',confirmed:true,target:{id:'existing',email:'new@example.test',role:'admin',assigned_institute:'other'}});
 const result=await invoke({email:'new@example.test',role:'admin',assigned_institute:'ucsd',new_member_only:true});
 assert.equal(result.statusCode,409);assert.match(result.payload.error,/already belongs/);assert.equal(emails().length,0);
 assert.equal(state.requests.filter(request=>request.path==='/rest/v1/rpc/reserve_team_invitation').length,0);
});

test('an explicit pending resend refuses a changed account identity, institution or role before email',async()=>{
 const id='20000000-0000-0000-0000-000000000001';
 for(const change of [{id:'20000000-0000-0000-0000-000000000002'},{assigned_institute:'other'},{role:'checkit_admin'}]){
  setup({role:'checkit_admin',target:{id,email:'new@example.test',role:'admin',assigned_institute:'ucsd',...change}});
  const result=await invoke({email:'new@example.test',role:'admin',assigned_institute:'ucsd',resend_profile_id:id});
  assert.equal(result.statusCode,409);assert.equal(emails().length,0);
 }
});
