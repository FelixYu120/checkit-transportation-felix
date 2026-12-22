import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { inviteSystemAdmin, fetchSystemAdminInvitationSetup, fetchSystemAdminMembers } from './SystemAdminData.js';
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function fixture({ role = 'checkit_admin', ready = true, target = null, pending = [], archived = false, permissionError = false, permissions = ['team.users.invite'] } = {}) {
  const requests = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }), getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
    from: () => {
      let email = false;
      return { select() { return this; }, eq(key) { if (key === 'email') email = true; return this; },
        maybeSingle: async () => ({ data: email ? target : { id: 'actor', role, assigned_institute: 'a' } }) };
    },
    rpc: async name => {
      if (name === 'portal_account_ready') return { data: ready };
      if (name === 'team_permission_status') return permissionError ? { error: { code: 'PGRST202' } } : { data: { profile_id: 'actor', role, access_version: 2, invite_users_version: 1, permissions } };
      if (name === 'system_admin_organization_directory') return { data: [{ institute_id: 'a', full_name: 'First', archived_at: archived ? '2026-12-21T00:00:00Z' : null }] };
      if (name === 'pending_team_invitations') return { data: pending };
      throw new Error(name);
    },
  };
  globalThis.fetch = async (url, input) => { requests.push({ url, input }); return new Response(JSON.stringify({ ok: true, role: 'checkit_admin' }), { status: 200 }); };
  return { client, requests };
}
test('new system admin invitations use canonical authority and fixed role without copying scopes', async () => {
  const { client, requests } = fixture();
  assert.equal((await fetchSystemAdminInvitationSetup(client)).assignedInstitute, 'a');
  await inviteSystemAdmin(client, { email: 'NEW@example.test', assigned_institute: 'a' });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].input.headers.Authorization, 'Bearer test-token');
  assert.deepEqual(JSON.parse(requests[0].input.body), { email: 'new@example.test', role: 'checkit_admin', assigned_institute: 'a', access_mode: 'all', locations: [], groups: [] });
});
for (const options of [{ role: 'admin' }, { ready: false }, { permissionError: true }, { permissions: 'team.users.invite' }, { archived: true }, { target: { id: 'existing', role: 'admin' } }]) test(`unverified or invalid system admin invitation is blocked: ${JSON.stringify(options)}`, async () => {
  const { client, requests } = fixture(options);
  await assert.rejects(inviteSystemAdmin(client, { email: 'new@example.test', assigned_institute: 'a' }));
  assert.equal(requests.length, 0);
});
test('resend verifies pending identity and preserves the current institution', async () => {
  const options = { target: { id: 'pending', role: 'checkit_admin', email: 'new@example.test', assigned_institute: 'original' }, pending: [{ id: 'pending' }] };
  const { client, requests } = fixture(options);
  await inviteSystemAdmin(client, { email: 'new@example.test', assigned_institute: 'different', resendId: 'pending' });
  assert.equal(JSON.parse(requests[0].input.body).assigned_institute, 'original');
  const accepted = fixture({ ...options, pending: [] });
  await assert.rejects(inviteSystemAdmin(accepted.client, { email: 'new@example.test', resendId: 'pending' }), /no longer pending/);
  assert.equal(accepted.requests.length, 0);
});
test('team status enrichment uses server invitation and sign-in records', async () => {
  const { client } = fixture();
  client.from = () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, maybeSingle: async () => ({ data: { id: 'actor', role: 'checkit_admin' } }), range: async start => ({ data: start ? [] : [{ id: 'pending', role: 'checkit_admin' }, { id: 'accepted', role: 'checkit_admin' }, { id: 'legacy', role: 'checkit_admin' }] }) });
  const rpc = client.rpc;
  client.rpc = name => name === 'pending_team_invitations' ? { data: [{ id: 'pending', invitation_expires_at: '2027-01-01T00:00:00Z' }] } : name === 'team_member_access_status' ? { data: [{ id: 'accepted', access_status: 'awaiting_sign_in' }] } : rpc(name);
  assert.deepEqual((await fetchSystemAdminMembers(client)).map(member => member.access_status), ['pending_invite', 'awaiting_sign_in', 'unknown']);
});
