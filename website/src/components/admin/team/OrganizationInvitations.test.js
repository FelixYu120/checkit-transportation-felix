import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchOrganizationInvitationSetup, inviteOrganizationMember, fetchOrganizationInvitations, resendOrganizationInvitation, revokeOrganizationInvitation } from './OrganizationInvitations.js';
const originalFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=originalFetch;});
const roleId='10000000-0000-0000-0000-000000000001';
function fixture(options={}) {
 const state={role:'checkit_admin',ready:true,archived:false,existing:null,groupScope:false,pendingInvitations:[],revokeCalls:[],...options};const requests=[];
 const workspace={institutes:[{id:'customer',name:'Customer'}],locations:[{kind:'room',id:'room-a',institute_id:'customer',label:'Room A'},{kind:'room',id:'other-room',institute_id:'other',label:'Other'}],members:[],delegation_version:1,actor_permissions:['team.users.invite'],grantable_permissions:['analytics.read'],editable_role_ids:[],custom_roles:[{id:roleId,name:'Viewer',institute_id:'customer'},{id:'other',name:'Other role',institute_id:'other'}],role_assignments:[],groups_version:1,invite_users_version:1,can_grant_all:true,group_catalog:[{institute_id:'customer',name:'Readers',scope_configured:true,access_mode:'selected',locations:[{kind:'room',id:'room-a'}]}]};
 const client={auth:{getUser:async()=>({data:{user:{id:'actor'}}}),getSession:async()=>({data:{session:{access_token:'caller-token'}}})},from:()=>{let target=false;return {select(){return this;},eq(key){target=key==='email';return this;},maybeSingle:async()=>({data:target?state.existing:{id:'actor',role:state.role,assigned_institute:'home'}})};},rpc:async(name,input)=>{
  if(name==='portal_account_ready')return {data:state.ready};
  if(name==='team_permission_status')return state.missingPermission?{error:{code:'PGRST202'}}:{data:{profile_id:'actor',role:state.role,access_version:2,invite_users_version:1,permissions:['team.users.invite']}};
  if(name==='system_admin_organization_details')return {data:{institute_id:'customer',full_name:'Customer',version:'0',contacts:[],members:[],onboarding_status:'not_started',archived_at:state.archived?'2026-12-21T12:00:00Z':null}};
  if(name==='system_admin_organization_invitations')return {data:state.pendingInvitations};
  if(name==='revoke_system_admin_organization_invitation'){state.revokeCalls.push(input);return {data:{id:input.target_profile_id,assigned_institute:input.target_institute,invitation_sent_at:input.expected_issued_at,status:'revoked'}};}
  if(name==='team_roles_workspace')return state.missingWorkspace?{error:{code:'PGRST202'}}:{data:workspace};
  throw new Error(name);
 }};
 globalThis.fetch=async(url,input)=>{requests.push({url,input});const body=JSON.parse(input.body);return new Response(JSON.stringify({ok:true,email:body.email,role:body.role}),{status:200});};
 return {client,workspace,requests,state};
}
const all={access_mode:'all',locations:[],groupsText:''};
test('customer invitations stay fixed to the detail organization and use its saved role',async()=>{
 const {client,requests}=fixture();const setup=await fetchOrganizationInvitationSetup(client,'customer');
 assert.deepEqual(setup.roles.map(role=>role.value),['admin',`custom:${roleId}`]);assert.equal(setup.locations.length,1);
 await inviteOrganizationMember(client,'customer',{email:'NEW@example.test',roleValue:`custom:${roleId}`,access:all});
 assert.deepEqual(JSON.parse(requests[0].input.body),{email:'new@example.test',role:'field_operator',custom_role_id:roleId,assigned_institute:'customer',access_mode:'all',locations:[],groups:[],new_member_only:true});
 assert.equal(requests[0].input.headers.Authorization,'Bearer caller-token');
});
for(const options of [{role:'admin'},{ready:false},{archived:true},{missingPermission:true},{missingWorkspace:true},{existing:{id:'existing'}}])test(`invalid customer invitation is rejected without email: ${JSON.stringify(options)}`,async()=>{
 const {client,requests}=fixture(options);await assert.rejects(inviteOrganizationMember(client,'customer',{email:'new@example.test',roleValue:`custom:${roleId}`,access:all}));assert.equal(requests.length,0);
});
test('protected and foreign roles and locations cannot be selected from this form',async()=>{
 const {client,requests}=fixture();
 for(const roleValue of ['checkit_admin','checkit_field_operator','custom:other'])await assert.rejects(inviteOrganizationMember(client,'customer',{email:'new@example.test',roleValue,access:all}),/organization role/);
 await assert.rejects(inviteOrganizationMember(client,'customer',{email:'new@example.test',roleValue:'admin',access:{access_mode:'selected',groupsText:'',locations:[{kind:'room',id:'other-room'}]}}),/available locations/);
 assert.equal(requests.length,0);
});
test('one configured group supplies exactly the reviewed location scope',async()=>{
 const {client,requests}=fixture();
 await inviteOrganizationMember(client,'customer',{email:'new@example.test',roleValue:`custom:${roleId}`,access:{access_mode:'selected',locations:[{kind:'room',id:'room-a'}],groupsText:'Readers'}});
 assert.deepEqual(JSON.parse(requests[0].input.body).groups,['Readers']);
 await assert.rejects(inviteOrganizationMember(client,'customer',{email:'other@example.test',roleValue:'admin',access:{...all,groupsText:'Readers'}}),/Group access changed/);
});

const invitation={id:'20000000-0000-0000-0000-000000000001',email:'pending@example.test',role:'admin',assigned_institute:'customer',status:'pending',invitation_sent_at:'2026-12-21T00:00:00Z',invitation_expires_at:'2026-12-21T00:15:00Z'};
test('resends keep the pending account identity, institution and saved role without replacing scopes',async()=>{
 const {client,requests}=fixture({pendingInvitations:[invitation]});
 await resendOrganizationInvitation(client,'customer',invitation);
 assert.deepEqual(JSON.parse(requests[0].input.body),{email:invitation.email,role:'admin',assigned_institute:'customer',resend_profile_id:invitation.id});
});
test('accepted, renewed, archived or suspended invitations cannot be silently resent',async()=>{
 for(const options of [{pendingInvitations:[]},{pendingInvitations:[{...invitation,invitation_sent_at:'2026-12-21T01:00:00Z'}]},{pendingInvitations:[invitation],archived:true},{pendingInvitations:[{...invitation,suspended_at:'2026-12-21T00:01:00Z'}]}]){
  const {client,requests}=fixture(options);await assert.rejects(resendOrganizationInvitation(client,'customer',invitation));assert.equal(requests.length,0);
 }
});
test('revocation requires email confirmation and sends the exact reviewed invitation version',async()=>{
 const {client,state}=fixture({pendingInvitations:[invitation]});
 await assert.rejects(revokeOrganizationInvitation(client,'customer',invitation,'wrong@example.test'),/Type/);
 assert.equal(state.revokeCalls.length,0);
 await revokeOrganizationInvitation(client,'customer',invitation,invitation.email);
 assert.deepEqual(state.revokeCalls,[{target_institute:'customer',target_profile_id:invitation.id,expected_issued_at:invitation.invitation_sent_at,confirmation_email:invitation.email}]);
});
test('pending list rejects wrong-institution and System Admin entries instead of showing controls',async()=>{
 for(const changed of [{assigned_institute:'other'},{role:'checkit_admin'}]){
  const {client}=fixture({pendingInvitations:[{...invitation,...changed}]});await assert.rejects(fetchOrganizationInvitations(client,'customer'),/verified/);
 }
});
