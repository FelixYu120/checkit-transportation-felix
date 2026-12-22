import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOrganizationDirectory, reviewOrganizationLifecycle, setOrganizationArchived } from './organizationLifecycle.js';
function fixture({ role = 'checkit_admin', ready = true, error = null, changed = false } = {}) {
  const calls = [];
  const review = { institute_id: 'a', confirmation_name: 'First', version: 'opaque', archived_at: null };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { id: 'actor', role, assigned_institute: 'a' } }) }),
    rpc: async (name, input) => {
      calls.push({ name, input });
      if (name === 'portal_account_ready') return { data: ready };
      if (error) return { error };
      if (name === 'system_admin_institute_lifecycle_status') return { data: review };
      if (name === 'system_admin_organization_directory') return { data: [{ institute_id: 'a', full_name: 'First', archived_at: null }] };
      return { data: { institute_id: changed ? 'wrong' : 'a', full_name: 'First', archived: input.archive } };
    },
  };
  return { client, calls, review };
}
for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator']) test(`${role} cannot manage organization lifecycle`, async () => {
  const { client, calls } = fixture({ role });
  await assert.rejects(fetchOrganizationDirectory(client), /System admin/);
  await assert.rejects(reviewOrganizationLifecycle(client, 'a'), /System admin/);
  assert.equal(calls.length, 0);
});
test('archive requires completed sign-in and exact confirmation before mutation', async () => {
  const { client, review, calls } = fixture();
  await assert.rejects(setOrganizationArchived(client, review, 'first', true), /exactly/);
  assert.equal(calls.length, 0);
  await assert.rejects(reviewOrganizationLifecycle(fixture({ ready: false }).client, 'a'), /Complete sign-in/);
  await setOrganizationArchived(client, review, 'First', true);
  assert.deepEqual(calls.at(-1), { name: 'set_system_admin_institute_archived', input: { target_institute: 'a', confirmation_name: 'First', expected_version: 'opaque', archive: true } });
});
test('restore requires an archived review and confirms the exact result', async () => {
  const { client, review } = fixture();
  await assert.rejects(setOrganizationArchived(client, review, 'First', false), /Check/);
  review.archived_at = '2026-12-21T00:00:00Z';
  assert.equal((await setOrganizationArchived(client, review, 'First', false)).archived, false);
  const wrong = fixture({ changed: true });
  await assert.rejects(setOrganizationArchived(wrong.client, wrong.review, 'First', true), /could not be confirmed/);
});
test('missing archive setup fails closed and stale revisions are never retried', async () => {
  const missing = fixture({ error: { code: 'PGRST202' } });
  await assert.rejects(reviewOrganizationLifecycle(missing.client, 'a'), /setup/);
  const stale = fixture({ error: { code: '40001' } });
  await assert.rejects(setOrganizationArchived(stale.client, stale.review, 'First', true), { code: 'ORGANIZATION_CHANGED' });
  assert.equal(stale.calls.filter(call => call.name === 'set_system_admin_institute_archived').length, 1);
});
