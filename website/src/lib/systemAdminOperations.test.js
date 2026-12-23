import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOrganizationDetails, saveOrganizationDetails, reviewMemberStatus, setMemberSuspended, fetchAdminActivity } from './systemAdminOperations.js';
function fixture({role='checkit_admin',ready=true,error=null}={}) {
 const calls=[];
 const details={institute_id:'a',full_name:'First',version:'3',contacts:[],onboarding_status:'not_started',members:[]};
 const review={id:'member',confirmation_name:'Alice',version:'revision',suspended_at:null,is_self:false};
 const client={auth:{getUser:async()=>({data:{user:{id:'actor'}}})},from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{id:'actor',role,assigned_institute:'a'}})}),rpc:async(name,input)=>{
  calls.push({name,input});if(name==='portal_account_ready')return {data:ready};if(error)return {error};
  if(name==='system_admin_organization_details')return {data:details};
  if(name==='save_system_admin_organization_commercial')return {data:{...details,contacts:input.contacts,onboarding_status:input.onboarding_status,commercial:input.commercial,version:'4'}};
  if(name==='save_system_admin_organization_details')return {data:{...details,contacts:input.contacts,onboarding_status:input.onboarding_status,version:'4'}};
  if(name==='system_admin_member_status')return {data:review};
  if(name==='set_system_admin_member_suspended')return {data:{...review,version:'updated',suspended_at:input.suspend?'2026-12-21T00:00:00Z':null}};
  return {data:{entries:[],next_cursor:null,auth_history_available:true,auth_history_has_records:false}};
 }};return {client,calls,details,review};
}
for(const role of ['admin','viewer','field_operator','checkit_field_operator']) test(`${role} cannot read global customer details or activity`,async()=>{
 const {client,calls}=fixture({role});await assert.rejects(fetchOrganizationDetails(client,'a'),/System Admin/);await assert.rejects(fetchAdminActivity(client),/System Admin/);assert.equal(calls.length,0);
});
test('unfinished sign-in and missing management setup fail closed',async()=>{
 await assert.rejects(reviewMemberStatus(fixture({ready:false}).client,'member'),/Complete sign-in/);
 await assert.rejects(fetchAdminActivity(fixture({error:{code:'PGRST202'}}).client),/setup/);
});
test('contact edits use the reviewed version and normalize input without changing member access',async()=>{
 const {client,details,calls}=fixture();
 await saveOrganizationDetails(client,details,[{name:' Customer ',email:'CONTACT@EXAMPLE.TEST',phone:' 123 ',title:' Owner '}],'ready');
 assert.deepEqual(calls.at(-1),{name:'save_system_admin_organization_details',input:{target_institute:'a',expected_version:'3',contacts:[{name:'Customer',email:'contact@example.test',phone:'123',title:'Owner'}],onboarding_status:'ready'}});
 const writes=calls.length;await assert.rejects(saveOrganizationDetails(client,details,[{name:'No email',email:'bad'}],'ready'),/valid/);assert.equal(calls.length,writes);
});
test('suspension requires exact identity, current state and an account other than yourself',async()=>{
 const {client,review,calls}=fixture();
 await assert.rejects(setMemberSuspended(client,review,'alice',true),/exactly/);
 await assert.rejects(setMemberSuspended(client,{...review,is_self:true},'Alice',true),/exactly/);
 await assert.rejects(setMemberSuspended(client,review,'Alice',false),/exactly/);
 assert.equal(calls.length,0);
 await setMemberSuspended(client,review,'Alice',true);
 assert.deepEqual(calls.at(-1).input,{target_profile_id:'member',confirmation_name:'Alice',expected_version:'revision',suspend:true});
});
test('stale versions retain the draft and do not retry writes',async()=>{
 const {client,review,calls}=fixture({error:{code:'40001'}});
 await assert.rejects(setMemberSuspended(client,review,'Alice',true),{code:'RECORD_CHANGED'});
 assert.equal(calls.filter(call=>call.name==='set_system_admin_member_suspended').length,1);
});
test('activity passes the server cursor and distinguishes empty Auth history',async()=>{
 const {client,calls}=fixture();const cursor={at:'2026-12-21T00:00:00Z',key:'auth:previous'};
 const result=await fetchAdminActivity(client,{cursor,search:' Alice '});
 assert.deepEqual(calls.at(-1).input,{page_size:50,before_at:cursor.at,before_key:cursor.key,search:'Alice'});
 assert.equal(result.auth_history_has_records,false);
});

test('commercial edits save atomically with contacts and the shared reviewed version', async () => {
 const {client,details,calls}=fixture();
 const result=await saveOrganizationDetails(client,details,[],details.onboarding_status,{amount:'1200.00',currency:'usd',billing_status:'Current',contract_status:'Signed'});
 assert.equal(result.version,'4');
 assert.deepEqual(calls.at(-1),{name:'save_system_admin_organization_commercial',input:{target_institute:'a',expected_version:'3',contacts:[],onboarding_status:'not_started',commercial:{amount:'1200.00',currency:'USD',billing_status:'Current',contract_status:'Signed'}}});
});
test('invalid commercial values never reach a write', async () => {
 const {client,details,calls}=fixture();
 for (const commercial of [{amount:'-1',currency:'USD'},{amount:'10'},{start_date:'2026-03-01',end_date:'2026-02-01'},{start_date:'2026-02-30'},{billing_email:'bad'},{amount:'1e3',currency:'USD'},{contract_status:'Active'},{currency:'US'},{unexpected:'value'}]) {
  await assert.rejects(saveOrganizationDetails(client,details,[],details.onboarding_status,commercial));
 }
 assert.equal(calls.length,0);
});
test('missing setup, stale writes and unverifiable commercial receipts fail closed', async () => {
 for (const code of ['PGRST202','40001']) {
  const {client,details}=fixture({error:{code}});
  await assert.rejects(saveOrganizationDetails(client,details,[],details.onboarding_status,{}),code==='40001'?{code:'RECORD_CHANGED'}:/setup/);
 }
 const {client,details}=fixture(); const rpc=client.rpc;
 client.rpc=async(name,input)=>name==='save_system_admin_organization_commercial'?{data:{...details,commercial:{amount:'99',currency:'USD'}}}:rpc(name,input);
 await assert.rejects(saveOrganizationDetails(client,details,[],details.onboarding_status,{}),/could not be confirmed/);
});
