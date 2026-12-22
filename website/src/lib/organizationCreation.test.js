import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrganization, organizationSlug, validateOrganization } from './organizationCreation.js';

function fixture({ role = 'checkit_admin', ready = true, response, reject = false } = {}) {
  const calls = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    from(table) {
      assert.equal(table, 'profile', 'creation never falls back to an unchecked table insert');
      const query = { select() { return query; }, eq() { return query; },
        maybeSingle: async () => ({ data: { id: 'actor', role, assigned_institute: 'a' } }) };
      return query;
    },
    rpc: async (name, input) => {
      calls.push({ name, input });
      if (name === 'portal_account_ready') return { data: ready };
      assert.equal(name, 'create_system_admin_institute');
      if (reject) throw new Error('Network unavailable');
      return response === undefined ? { data: { institute_id: input.organization_slug, full_name: input.organization_name } } : response;
    },
  };
  return { client, calls };
}
const draft = { name: 'Acme University', slug: 'acme-university' };

test('suggested slugs handle accents and whitespace and preserve valid URL segments', () => {
  assert.equal(organizationSlug(' Université  de Montréal '), 'universite-de-montreal');
  assert.equal(organizationSlug('  University & College!! '), 'university-college');
  assert.equal(organizationSlug('123 Company'), 'org-123-company');
  assert.ok(organizationSlug('A'.repeat(100)).length <= 50);
  assert.deepEqual(validateOrganization({ name: '  Acme   University ', slug: ' ACME-UNIVERSITY ' }), draft);
});

test('creation uses the authenticated RPC and confirms the saved organization', async () => {
  const { client, calls } = fixture();
  assert.deepEqual(await createOrganization(client, draft), { institute_id: draft.slug, full_name: draft.name });
  assert.deepEqual(calls, [{ name: 'portal_account_ready', input: undefined },
    { name: 'create_system_admin_institute', input: { organization_name: draft.name, organization_slug: draft.slug } }]);
});

for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator', 'user']) {
  test(`${role} cannot submit organization creation`, async () => {
    const { client, calls } = fixture({ role });
    await assert.rejects(createOrganization(client, draft), /Only system admins/);
    assert.deepEqual(calls, []);
  });
}

for (const ready of [false, null, 'true']) test(`incomplete readiness ${JSON.stringify(ready)} fails closed`, async () => {
  const { client, calls } = fixture({ ready });
  await assert.rejects(createOrganization(client, draft), /Complete sign-in/);
  assert.equal(calls.length, 1);
});

for (const slug of ['', 'a', '123', 'campus_a', 'two words', 'campus--a', '-campus', 'campus-', 'rvbd290f', 'a'.repeat(51)]) {
  test(`invalid or reserved slug ${slug.slice(0, 20)} never reaches the server`, async () => {
    const { client, calls } = fixture();
    await assert.rejects(createOrganization(client, { ...draft, slug }), /slug/);
    assert.deepEqual(calls, []);
  });
}

for (const name of ['', '  ', 'x', 'x'.repeat(151)]) test('invalid names never reach the server', async () => {
  const { client, calls } = fixture();
  await assert.rejects(createOrganization(client, { ...draft, name }), /organization name/);
  assert.deepEqual(calls, []);
});

for (const [code, message] of [['PGRST202', /not set up/], ['23505', /already in use/], ['42501', /access changed/]]) {
  test(`server ${code} is visible without a fallback write`, async () => {
    const { client, calls } = fixture({ response: { error: { code } } });
    await assert.rejects(createOrganization(client, draft), message);
    assert.equal(calls.length, 2);
  });
}

for (const data of [null, {}, { institute_id: 'wrong', full_name: draft.name }, { institute_id: draft.slug, full_name: 'wrong' }]) {
  test('unconfirmed responses cannot claim successful creation', async () => {
    const { client } = fixture({ response: { data } });
    await assert.rejects(createOrganization(client, draft), /could not be confirmed/);
  });
}

test('network errors are not automatically retried', async () => {
  const { client, calls } = fixture({ reject: true });
  await assert.rejects(createOrganization(client, draft), /Check Organizations before trying again/);
  assert.equal(calls.length, 2);
});
