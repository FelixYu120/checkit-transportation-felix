import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { reviewSystemAdminRemoval, removeSystemAdminMember } from './SystemAdminData.js';

const actorId = '00000000-0000-0000-0000-000000000001';
const memberId = '00000000-0000-0000-0000-000000000002';
const member = { id: memberId, full_name: 'Alex Admin', email: 'alex@example.test', role: 'checkit_admin' };
const review = { ...member, confirmation_name: member.full_name };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function fixture({ actorRole = 'checkit_admin', target = member, ready = true, denied = false, pending = [], result = { ok: true, removed: true, memberId } } = {}) {
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify(result));
  };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: actorId } } }),
      getSession: async () => ({ data: { session: { access_token: 'fixture-session-token' } } }),
    },
    rpc: async name => {
      if (name === 'pending_team_account_removals') return { data: pending };
      assert.equal(name, 'portal_account_ready'); return { data: ready };
    },
    from(table) {
      assert.equal(table, 'profile', 'account removal never falls back to deleting a profile row');
      let id;
      const query = { select() { return query; }, eq(_key, value) { id = value; return query; },
        maybeSingle: async () => id === actorId
          ? { data: { id: actorId, role: actorRole } }
          : denied ? { error: new Error('Denied') } : { data: target } };
      return query;
    },
  };
  return { client, requests };
}

test('review checks the current canonical actor and selected system admin identity', async () => {
  const { client, requests } = fixture();
  assert.deepEqual(await reviewSystemAdminRemoval(client, memberId), review);
  assert.deepEqual(requests, []);
});
test('a member without a name confirms their email instead', async () => {
  const { client } = fixture({ target: { ...member, full_name: '  ' } });
  assert.equal((await reviewSystemAdminRemoval(client, memberId)).confirmation_name, member.email);
});
test('exact-name confirmation uses the complete account-removal endpoint with the session token', async () => {
  const { client, requests } = fixture();
  assert.deepEqual(await removeSystemAdminMember(client, review, review.confirmation_name), { ok: true, removed: true, memberId });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/api\/team\/remove$/);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer fixture-session-token');
  assert.deepEqual(JSON.parse(requests[0].options.body), { memberId });
});
for (const confirmation of ['', 'alex admin', 'Alex', 'Alex Admin ']) test('incorrect name confirmation never sends a removal request', async () => {
  const { client, requests } = fixture();
  await assert.rejects(removeSystemAdminMember(client, review, confirmation), /exactly/);
  assert.deepEqual(requests, []);
});
for (const actorRole of ['admin', 'viewer', 'user', 'field_operator', 'checkit_field_operator']) test(`${actorRole} cannot remove a system admin`, async () => {
  const { client, requests } = fixture({ actorRole });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /Only system admins/);
  assert.deepEqual(requests, []);
});
test('self-removal cannot reach account cleanup', async () => {
  const { client, requests } = fixture();
  await assert.rejects(removeSystemAdminMember(client, { ...review, id: actorId }, review.confirmation_name), /cannot remove yourself/);
  assert.deepEqual(requests, []);
});
for (const ready of [false, null, 'true']) test(`incomplete sign-in ${JSON.stringify(ready)} cannot remove members`, async () => {
  const { client, requests } = fixture({ ready });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /Complete sign-in/);
  assert.deepEqual(requests, []);
});
for (const target of [null, { ...member, id: 'other' }, { ...member, role: 'admin' }]) test('missing or changed target roles cannot remove a different account', async () => {
  const { client, requests } = fixture({ target });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /no longer available/);
  assert.deepEqual(requests, []);
});
for (const target of [{ ...member, full_name: 'Renamed Admin' }, { ...member, email: 'changed@example.test' }]) test('identity changes require a new confirmation', async () => {
  const { client, requests } = fixture({ target });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /changed/);
  assert.deepEqual(requests, []);
});
test('target permission denials do not start deletion', async () => {
  const { client, requests } = fixture({ denied: true });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /Denied/);
  assert.deepEqual(requests, []);
});
test('partial account-removal responses cannot hide a row or claim success', async () => {
  const { client } = fixture({ result: { ok: true, removed: false, memberId } });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /could not be confirmed/);
});


test('a manual retry can finish a journaled removal after preparation revoked the global role', async () => {
  const { client, requests } = fixture({ target: { ...member, role: 'viewer' }, pending: [{ ...member, role: 'viewer' }] });
  await removeSystemAdminMember(client, review, review.confirmation_name);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /api\/team\/remove$/);
});

test('a demoted viewer without a removal journal cannot pass the retry check', async () => {
  const { client, requests } = fixture({ target: { ...member, role: 'viewer' } });
  await assert.rejects(removeSystemAdminMember(client, review, review.confirmation_name), /no longer available/);
  assert.equal(requests.length, 0);
});
