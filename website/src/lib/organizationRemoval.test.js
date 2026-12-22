import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewOrganizationRemoval, removeOrganization } from './organizationRemoval.js';

const review = { institute_id: 'empty-campus', confirmation_name: 'Empty Campus', version: '123:(0,1)', blockers: [], can_remove: true };
function fixture({ role = 'checkit_admin', ready = true, status = review, removed = { institute_id: review.institute_id, removed: true }, error, reject = false } = {}) {
  const calls = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    from(table) {
      assert.equal(table, 'profile', 'there is no unchecked table-delete fallback');
      const query = { select() { return query; }, eq() { return query; },
        maybeSingle: async () => ({ data: { id: 'actor', role, assigned_institute: 'a' } }) };
      return query;
    },
    rpc: async (name, input) => {
      calls.push({ name, input });
      if (name === 'portal_account_ready') return { data: ready };
      if (reject) throw new Error('Network unavailable');
      if (error) return { error };
      return { data: name === 'system_admin_institute_removal_status' ? status : removed };
    },
  };
  return { client, calls };
}

test('the review comes from the authorized server and includes current blockers and version', async () => {
  const { client, calls } = fixture();
  assert.deepEqual(await reviewOrganizationRemoval(client, review.institute_id), review);
  assert.equal(calls[1].name, 'system_admin_institute_removal_status');
  assert.deepEqual(calls[1].input, { target_institute: review.institute_id });
});
test('removal sends the exact confirmed name and reviewed version and requires server confirmation', async () => {
  const { client, calls } = fixture();
  assert.deepEqual(await removeOrganization(client, review, 'Empty Campus'), { institute_id: review.institute_id, removed: true });
  assert.deepEqual(calls[1], { name: 'remove_system_admin_institute', input: {
    target_institute: review.institute_id, confirmation_name: review.confirmation_name, expected_version: review.version,
  } });
});
for (const role of ['admin', 'viewer', 'user', 'field_operator', 'checkit_field_operator']) test(`${role} cannot review or remove organizations`, async () => {
  const { client, calls } = fixture({ role });
  await assert.rejects(reviewOrganizationRemoval(client, review.institute_id), /Only system admins/);
  await assert.rejects(removeOrganization(client, review, review.confirmation_name), /Only system admins/);
  assert.deepEqual(calls, []);
});
for (const ready of [false, null, 'true']) test(`incomplete sign-in ${JSON.stringify(ready)} fails closed`, async () => {
  const { client, calls } = fixture({ ready });
  await assert.rejects(removeOrganization(client, review, review.confirmation_name), /Complete sign-in/);
  assert.equal(calls.length, 1);
});
for (const confirmation of ['', 'empty campus', 'Empty', 'Empty Campus ']) test(`incorrect confirmation ${JSON.stringify(confirmation)} sends no request`, async () => {
  const { client, calls } = fixture();
  await assert.rejects(removeOrganization(client, review, confirmation), /exactly/);
  assert.deepEqual(calls, []);
});
for (const status of [null, {}, { ...review, institute_id: 'other' }, { ...review, version: '' },
  { ...review, blockers: ['members'], can_remove: true }, { ...review, can_remove: false }, { ...review, blockers: [42] }]) {
  test('missing, inconsistent or wrong-target reviews never enable removal', async () => {
    const { client } = fixture({ status });
    await assert.rejects(reviewOrganizationRemoval(client, review.institute_id), /could not be confirmed/);
  });
}
test('a blocked organization cannot be submitted even with its exact name', async () => {
  const { client, calls } = fixture();
  await assert.rejects(removeOrganization(client, { ...review, can_remove: false, blockers: ['members'] }, review.confirmation_name), /empty/);
  assert.deepEqual(calls, []);
});
for (const [code, message] of [['PGRST202', /not set up/], ['42501', /System admin access/], ['23503', /linked data/],
  ['P0002', /no longer available/], ['55P03', /being updated/]]) test(`server ${code} fails without another delete route`, async () => {
  const { client, calls } = fixture({ error: { code } });
  await assert.rejects(removeOrganization(client, review, review.confirmation_name), message);
  assert.equal(calls.length, 2);
});
test('a stale review requires an explicit new check', async () => {
  const { client } = fixture({ error: { code: '40001' } });
  await assert.rejects(removeOrganization(client, review, review.confirmation_name), { code: 'ORGANIZATION_CHANGED' });
});
for (const removed of [null, {}, { removed: true, institute_id: 'other' }, { removed: false, institute_id: review.institute_id }]) {
  test('partial responses cannot claim a successful removal', async () => {
    const { client } = fixture({ removed });
    await assert.rejects(removeOrganization(client, review, review.confirmation_name), /could not be confirmed/);
  });
}
test('uncertain network outcomes are never automatically retried', async () => {
  const { client, calls } = fixture({ reject: true });
  await assert.rejects(removeOrganization(client, review, review.confirmation_name), /Refresh Organizations/);
  assert.equal(calls.length, 2);
});
