import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { fetchInstitutionTeamMembers, removeTeamMember, inviteTeamMember, updateTeamMemberRole, fetchTeamWorkspace, deleteTeamRole, updateTeamMemberGroups } from "./TeamData.js";

test('role updates use the authorized RPC and require the matching member and role', async () => {
  const calls = [];
  const client = {rpc: async (name, input) => {
    calls.push({name, input});
    return {data:{id:'member',role:'field_operator',custom_role_id:'custom-role'},error:null};
  }};
  assert.equal((await updateTeamMemberRole(client,'member','custom:custom-role')).role, 'field_operator');
  assert.deepEqual(calls, [{name:'assign_team_custom_role', input:{target_profile_id:'member', target_role_id:'custom-role'}}]);
});

for (const data of [null, {}, {id:'other',role:'admin'}, {id:'member',role:'viewer'}]) test(`unconfirmed role updates fail: ${JSON.stringify(data)}`, async () => {
  await assert.rejects(updateTeamMemberRole({rpc:async()=>({data,error:null})},'member','admin'), /could not be confirmed/);
});

test('role update permission errors remain visible and invalid requests never call the RPC', async () => {
  await assert.rejects(updateTeamMemberRole({rpc:async()=>({error:new Error('Only admins can manage team roles.')})},'member','admin'), /Only admins/);
  const client = {rpc:async()=>assert.fail('Must not send an invalid role update')};
  await assert.rejects(updateTeamMemberRole(client,'member','owner'), /Choose a role/);
  await assert.rejects(updateTeamMemberRole(client,'','viewer'), /Choose a member/);
});

const createTeam = ({ role = "checkit_admin", invitations = [], access = [] } = {}) => {
  const profiles = new Map([
    ["manager", { id: "manager", role, assigned_institute: "institute-a", full_name: "Manager" }],
    ["member", { id: "member", role: "viewer", assigned_institute: "institute-a", full_name: "Team Member" }],
    ["removed", { id: "removed", role: "viewer", assigned_institute: null, full_name: "Removed Member" }],
    ["other-institute", { id: "other-institute", role: "viewer", assigned_institute: "institute-b", full_name: "Other Member" }],
  ]);
  const calls = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: "manager" } }, error: null }) },
    from(table) {
      assert.equal(table, "profile");
      const filters = [];
      let single = false;
      const execute = async () => {
        const rows = [...profiles.values()].filter(row => filters.every(filter => filter(row)));
        return { data: single ? rows[0] || null : rows, error: null };
      };
      const query = {
        select() { return query; },
        eq(key, value) { filters.push(row => row[key] === value); return query; },
        not(key, operator, value) { assert.equal(operator, "is"); filters.push(row => row[key] !== value); return query; },
        order() { return query; },
        maybeSingle() { single = true; return execute(); },
        then(resolve, reject) { return execute().then(resolve, reject); },
      };
      return query;
    },
    async rpc(name) {
      calls.push({ name });
      assert.ok(['pending_team_account_removals', 'pending_team_invitations', 'team_member_access_status'].includes(name));
      return { data: name === 'pending_team_invitations' ? invitations : name === 'team_member_access_status' ? access : [], error: null };
    },
  };
  return { supabase, calls };
};

test("institution admins only load members assigned to their own institution", async () => {
  const { supabase } = createTeam({ role: "admin" });
  assert.deepEqual((await fetchInstitutionTeamMembers(supabase)).members.map(member => member.id), ["manager", "member"]);
});

test("pending cleanups remain visible after reloading so an administrator can retry", async () => {
  const { supabase } = createTeam({ role: "admin" });
  supabase.rpc = async name => {
    if (['pending_team_invitations','team_member_access_status'].includes(name)) return { data: [], error: null };
    assert.equal(name, 'pending_team_account_removals');
    return { data: [{ id: 'pending', role: 'viewer', assigned_institute: null }], error: null };
  };
  const result = await fetchInstitutionTeamMembers(supabase);
  assert.equal(result.members.find(member => member.id === 'pending').removal_pending, true);
});

test('permanent removal sends the signed-in token and requires server confirmation', async () => {
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ ok: true, removed: true, memberId: 'member' }));
  };
  await removeTeamMember(inviteClient, 'member');
  assert.match(request.url, /\/api\/team\/remove$/);
  assert.equal(request.options.headers.Authorization, 'Bearer session-token');
  assert.deepEqual(JSON.parse(request.options.body), { memberId: 'member' });
});

for (const payload of [{}, {ok:true}, {ok:true,removed:false,memberId:'member'}, {ok:true,removed:true,memberId:'other'}]) {
  test(`a partial removal response never claims permanent deletion: ${JSON.stringify(payload)}`, async () => {
    globalThis.fetch = async () => new Response(JSON.stringify(payload));
    await assert.rejects(removeTeamMember(inviteClient, 'member'), /Removal could not be confirmed/);
  });
}

test('missing removal deployment does not fall back to membership detachment', async () => {
  globalThis.fetch = async () => new Response('<html>App fallback</html>', {status:404});
  await assert.rejects(removeTeamMember(inviteClient, 'member'), /unavailable/);
});

test('cleanup failures stay visible and retryable', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({error:'Cleanup is incomplete. Retry removal.'}), {status:500});
  await assert.rejects(removeTeamMember(inviteClient, 'member'), /Cleanup is incomplete/);
});

test('signed-out removal never calls the backend', async () => {
  globalThis.fetch = () => { throw new Error('Must not call backend'); };
  await assert.rejects(removeTeamMember({auth:{getSession:async()=>({data:{session:null}})}},'member'), /Sign in/);
});

const inviteClient = { auth: { getSession: async () => ({ data: { session: { access_token: 'session-token' } } }) } };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('invitations send the selected role, signed-in token and normalized email, and require confirmation', async () => {
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ ok: true, email: 'new@example.test' }));
  };
  for (const role of ['viewer', 'field_operator', 'admin', 'checkit_field_operator', 'checkit_admin']) {
    assert.equal((await inviteTeamMember(inviteClient, { email: ' NEW@Example.Test ', role })).ok, true);
    assert.equal(request.url, 'https://checkit-transportation-felix.vercel.app/api/team/invite');
    assert.equal(request.options.headers.Authorization, 'Bearer session-token');
    assert.deepEqual(JSON.parse(request.options.body), { email: 'new@example.test', role });
  }
});

for (const body of ['<!doctype html><html>App fallback</html>', '{}', '{"ok":false}', '']) {
  test(`an HTTP 200 response without invitation confirmation is rejected (${body.slice(0, 20) || 'empty'})`, async () => {
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(inviteTeamMember(inviteClient, { email: 'new@example.test', role: 'viewer' }), /could not be confirmed/i);
  });
}

test('invitation errors from the server remain visible', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Email delivery is not configured' }), { status: 503 });
  await assert.rejects(inviteTeamMember(inviteClient, { email: 'new@example.test', role: 'viewer' }), /Email delivery is not configured/);
});

test('signed-out invitations never call the backend', async () => {
  globalThis.fetch = () => { throw new Error('Must not call backend'); };
  await assert.rejects(inviteTeamMember({ auth: { getSession: async () => ({ data: { session: null } }) } }, { email: 'new@example.test', role: 'viewer' }), /Sign in/);
});


test("the directory stays institution-scoped before the photo and department columns exist", async () => {
  const columns = [];
  const queries = [];
  const member = { id: 'legacy-member', role: 'viewer', full_name: 'Legacy Member', assigned_institute: 'institute-a' };
  const supabase = {
    rpc: async () => ({data:[],error:null}),
    auth: { getUser: async () => ({ data: { user: { id: 'manager' } }, error: null }) },
    from() {
      let select;
      let single = false;
      const filters = [];
      const execute = async () => {
        columns.push(select);
        queries.push({ single, filters });
        if (select.includes('department')) return { error: { message: 'column profile.department does not exist' } };
        if (select.includes('avatar_path')) return { error: { message: 'column profile.avatar_path does not exist' } };
        return { data: single ? { id: 'manager', role: 'admin', assigned_institute: 'institute-a' } : [member], error: null };
      };
      const query = {
        select(value) { select = value; return this; },
        eq(key,value) { filters.push([key,value]); return this; },
        order() { return this; },
        maybeSingle() { single = true; return execute(); },
        then(resolve,reject) { return execute().then(resolve,reject); },
      };
      return query;
    },
  };
  const result = await fetchInstitutionTeamMembers(supabase);
  assert.equal(result.members[0].id, member.id);
  assert.equal(result.members[0].avatar_url, '');
  assert.equal(columns.length, 6);
  assert.ok(queries.filter(query => !query.single).every(query => query.filters.some(([key,value]) => key === 'assigned_institute' && value === 'institute-a')));
});


test('pending invitations annotate only returned directory members and preserve their role', async () => {
  const invitation = { id: 'member', invitation_sent_at: '2026-11-23T12:00:00Z', invitation_expires_at: '2026-11-23T12:15:00Z' };
  const { supabase } = createTeam({ role: 'admin', invitations: [invitation, { ...invitation, id: 'not-in-directory' }] });
  const result = await fetchInstitutionTeamMembers(supabase);
  const pending = result.members.find(member => member.id === 'member');
  assert.equal(pending.invitation_pending, true);
  assert.equal(pending.role, 'viewer');
  assert.equal(pending.invitation_expires_at, invitation.invitation_expires_at);
  assert.equal(result.members.find(member => member.id === 'manager').invitation_pending, false);
  assert.equal(result.members.some(member => member.id === 'not-in-directory'), false);
});

test('viewers do not request invitation management metadata', async () => {
  const { supabase, calls } = createTeam({ role: 'viewer' });
  const result = await fetchInstitutionTeamMembers(supabase);
  assert.equal(calls.some(call => call.name === 'pending_team_invitations'), false);
  assert.ok(result.members.every(member => member.invitation_pending === false));
});

test('an invitation status failure never guesses that a completed account needs an invitation', async () => {
  const { supabase } = createTeam();
  supabase.rpc = async name => name === 'pending_team_invitations'
    ? { error: new Error('Invitation status unavailable') }
    : { data: [], error: null };
  await assert.rejects(fetchInstitutionTeamMembers(supabase), /Invitation status unavailable/);
});


test('team access status annotates only visible members without changing resend eligibility',async()=>{
 const {supabase}=createTeam({role:'admin',access:[{id:'member',access_status:'awaiting_sign_in'},{id:'other-institute',access_status:'pending_invite'}]});
 const result=await fetchInstitutionTeamMembers(supabase);
 assert.equal(result.members.find(member=>member.id==='member').access_status,'awaiting_sign_in');
 assert.equal(result.members.find(member=>member.id==='member').invitation_pending,false);
 assert.equal(result.members.some(member=>member.id==='other-institute'),false);
});

test('missing team RPCs report setup required without falling back around authorization',async()=>{
  const calls=[];
  await assert.rejects(fetchTeamWorkspace({rpc:async name=>{calls.push(name);return {error:{code:'PGRST202'}};}}),error=>error.code==='TEAM_SETUP_REQUIRED');
  assert.deepEqual(calls,['team_roles_workspace']);
});
test('a permission denial remains distinct from missing setup',async()=>{
  await assert.rejects(fetchTeamWorkspace({rpc:async()=>({error:{code:'42501'}})}),error=>error.code==='TEAM_ACCESS_DENIED');
});

test('role definitions use the versioned RPC and require an exact confirmed response', async () => {
  const { saveTeamRole, archiveTeamRole } = await import('./TeamData.js');
  const input = { id: 'role-a', institute_id: 'a', name: 'Library Manager', permissions: ['analytics.read','locations.manage'], version: 1 };
  const calls = [];
  const client = { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { ...input, version: 2 }, error: null }; } };
  assert.equal((await saveTeamRole(client, input)).version, 2);
  assert.equal(calls[0].name, 'save_team_role'); assert.equal(calls[0].payload.expected_version, 1);
  for (const data of [{ ...input, version: 1 }, { ...input, version: 2, permissions: ['analytics.read'] }, { ...input, id: 'other', version: 2 }]) {
    await assert.rejects(saveTeamRole({ rpc: async () => ({ data, error: null }) }, input), /could not be confirmed/);
  }
  await assert.rejects(archiveTeamRole({ rpc: async () => ({ data: { id: 'other', archived: true }, error: null }) }, input), /could not be confirmed/);
});

test('workspace requires the custom-role catalog and role IDs cannot be confirmed as an admin level', async () => {
  const workspace = { delegation_version: 1, actor_permissions: [], grantable_permissions: [], editable_role_ids: [], institutes: [], locations: [], members: [], can_grant_all: true, custom_roles: [], role_assignments: [] };
  assert.equal(await fetchTeamWorkspace({ rpc: async name => { assert.equal(name, 'team_roles_workspace'); return { data: workspace, error: null }; } }), workspace);
  await assert.rejects(fetchTeamWorkspace({ rpc: async () => ({ data: { ...workspace, custom_roles: null }, error: null }) }), /setup is not finished/);
  await assert.rejects(updateTeamMemberRole({ rpc: async () => ({ data: { id: 'member', role: 'admin', custom_role_id: 'role-a' }, error: null }) }, 'member', 'custom:role-a'), /could not be confirmed/);
});


test('workspace loads roles, groups and live permissions in one RPC and fails closed on old setup', async () => {
  const calls = [];
  const data = { delegation_version: 1, actor_permissions: ['analytics.read'], grantable_permissions: ['analytics.read'], editable_role_ids: [], institutes: [], locations: [], members: [], custom_roles: [], role_assignments: [] };
  assert.equal(await fetchTeamWorkspace({ rpc: async name => { calls.push(name); return { data }; } }), data);
  assert.deepEqual(calls, ['team_roles_workspace']);
  await assert.rejects(fetchTeamWorkspace({ rpc: async () => ({ data: { ...data, delegation_version: undefined } }) }), error => error.code === 'TEAM_SETUP_REQUIRED');
});


test('a canceled team-controls read is retried once and recovers without changing permissions', async () => {
  const workspace = { delegation_version: 1, actor_permissions: ['analytics.read'], grantable_permissions: ['analytics.read'], editable_role_ids: [], institutes: [], locations: [], members: [], custom_roles: [], role_assignments: [] };
  let calls = 0;
  const client = { rpc: async name => { assert.equal(name, 'team_roles_workspace'); return ++calls === 1 ? { error: { code: '57014', message: 'canceling statement due to statement timeout' } } : { data: workspace }; } };
  assert.equal(await fetchTeamWorkspace(client), workspace);
  assert.equal(calls, 2);
});

test('repeated canceled reads stop after two attempts and permission denials are never retried', async () => {
  for (const [code, expectedCalls] of [['57014', 2], ['42501', 1], ['PGRST202', 1]]) {
    let calls = 0;
    await assert.rejects(fetchTeamWorkspace({ rpc: async () => { calls++; return { error: { code } }; } }));
    assert.equal(calls, expectedCalls);
  }
});

test('a timeout while reading profile rows retries that read without retrying role writes', async () => {
  const { supabase } = createTeam();
  const originalFrom = supabase.from;
  let reads = 0;
  supabase.from = table => {
    if (++reads === 1) return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ error: { code: '57014' } }) };
    return originalFrom(table);
  };
  assert.equal((await fetchInstitutionTeamMembers(supabase)).currentUserId, 'manager');
  let writes = 0;
  await assert.rejects(updateTeamMemberRole({ rpc: async () => { writes++; return { error: { code: '57014' } }; } }, 'member', 'admin'));
  assert.equal(writes, 1);
});

test('role deletion sends the explicit replacement and rejects an unconfirmed transfer', async () => {
  const calls=[];
  const client={rpc:async(name,input)=>{calls.push({name,input});return {data:{id:'old-role',archived:true,replacement_role_id:'new-role',reassigned_count:2}};}};
  await deleteTeamRole(client,{id:'old-role',version:3},'new-role');
  assert.deepEqual(calls,[{name:'delete_team_role',input:{target_role_id:'old-role',expected_version:3,replacement_role_id:'new-role'}}]);
  await assert.rejects(deleteTeamRole(client,{id:'old-role',version:3},'wrong-role'),/could not be confirmed/);
});
test('group membership sends group choices without a client-supplied location grant', async () => {
  const calls=[];
  const client={rpc:async(name,input)=>{calls.push({name,input});return {data:{id:'member',access_mode:'selected',locations:[{kind:'building',id:'one'}],groups:['Library']}};}};
  const saved=await updateTeamMemberGroups(client,'member',['Library']);
  assert.deepEqual(calls,[{name:'update_team_member_groups',input:{target_profile_id:'member',groups:['Library']}}]);
  assert.deepEqual(saved.locations,[{kind:'building',id:'one'}]);
});
test('a canceled group write is never retried automatically', async () => {
  let calls=0;
  const client={rpc:async()=>{calls++;return {error:{code:'57014',message:'statement timeout'}};}};
  await assert.rejects(updateTeamMemberGroups(client,'member',['Library']),error=>error.code==='57014');
  assert.equal(calls,1);
});


test('System Admin profiles remain hidden even when they are returned by the directory or pending cleanup',async()=>{
 const {supabase}=createTeam();
 const rpc=supabase.rpc;
 supabase.rpc=async name=>name==='pending_team_account_removals'?{data:[{id:'system-pending',role:'checkit_admin',assigned_institute:'institute-a'}],error:null}:rpc(name);
 const result=await fetchInstitutionTeamMembers(supabase);
 assert.equal(result.currentUserRole,'checkit_admin');
 assert.equal(result.currentUserId,'manager');
 assert.equal(result.currentUserInstitute,'institute-a');
 assert.deepEqual(result.members.map(member=>member.id),['member','other-institute']);
});
