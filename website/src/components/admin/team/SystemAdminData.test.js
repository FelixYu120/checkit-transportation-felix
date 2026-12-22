import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSystemAdminMembers } from './SystemAdminData.js';

function fixture({ role = 'checkit_admin', ready = true, denied = false } = {}) {
  const calls = [];
  // Include a global admin with no institution; assignments must not filter this directory.
  const profiles = [{ id: 'a', full_name: 'First', role: 'checkit_admin', assigned_institute: null },
    { id: 'b', full_name: 'Second', role: 'admin', assigned_institute: 'ucsd' },
    { id: 'c', full_name: 'Third', role: 'checkit_admin', assigned_institute: 'ucsd' }];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    rpc: async name => { calls.push(name); return { data: name === 'portal_account_ready' ? ready : [] }; },
    from(table) {
      assert.equal(table, 'profile');
      let filterRole;
      const query = {
        select() { return query; },
        eq(key, value) { if (key === 'role') filterRole = value; return query; },
        maybeSingle: async () => ({ data: { id: 'actor', role, assigned_institute: 'ucsd' } }),
        order() { return query; },
        range: async start => {
          calls.push({ start, role: filterRole });
          if (denied) return { error: { code: '42501', message: 'Denied' } };
          // Simulate a server page smaller than the requested 1,000 rows.
          return { data: profiles.filter(member => member.role === filterRole).slice(start, start + 1) };
        },
      };
      return query;
    },
  };
  return { client, calls };
}

test('system directory includes all system admins across paginated reads, including unassigned admins', async () => {
  const { client, calls } = fixture();
  assert.deepEqual((await fetchSystemAdminMembers(client)).map(member => member.id), ['a', 'c']);
  assert.deepEqual(calls, ['portal_account_ready', { start: 0, role: 'checkit_admin' },
    { start: 1, role: 'checkit_admin' }, { start: 2, role: 'checkit_admin' }, 'pending_team_invitations', 'team_member_access_status']);
});

for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator', 'user']) {
  test(`${role} cannot request the system admin directory`, async () => {
    const { client, calls } = fixture({ role });
    await assert.rejects(fetchSystemAdminMembers(client), /System admin access required/);
    assert.deepEqual(calls, []);
  });
}

test('incomplete sign-in cannot request admin profiles', async () => {
  const { client, calls } = fixture({ ready: false });
  await assert.rejects(fetchSystemAdminMembers(client), /Complete sign-in/);
  assert.deepEqual(calls, ['portal_account_ready']);
});

test('profile permission denials propagate without a fallback directory', async () => {
  const { client, calls } = fixture({ denied: true });
  await assert.rejects(fetchSystemAdminMembers(client), { code: '42501' });
  assert.equal(calls.length, 2);
});
