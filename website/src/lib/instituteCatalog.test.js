import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchInstituteCatalog } from './instituteCatalog.js';
import { selectedInstituteNavigation } from './selectedInstitute.js';

function client({ role = 'checkit_admin', ready = true, rpcError = null, metadata = null } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getUser: async () => ({ data: { user: { id: 'verified' } } }) },
    from(table) {
      let offset = 0;
      calls.push(table);
      const query = { select() { return query; }, eq() { return query; }, order() { return query; },
        range(start) { offset = start; return query; },
        maybeSingle: async () => ({ data: { id: 'verified', role, assigned_institute: 'a' } }),
        then(resolve) {
          const rows = table === 'institutes' ? [{ institute_id: 'a', full_name: 'First' }, { institute_id: 'b', full_name: 'Second' }] : metadata;
          return Promise.resolve(rows ? { data: rows.slice(offset, offset + 1) } : { error: { code: '42501' } }).then(resolve);
        } };
      return query;
    },
    async rpc(name) {
      calls.push(name);
      return name === 'portal_account_ready' ? { data: ready }
        : { data: [{ institute_id: 'a', full_name: 'First', area_count: 1, location_count: 2 }], error: rpcError };
    },
  };
}
test('installed overview RPC retains verified counts', async () => {
  const connection = client();
  assert.equal((await fetchInstituteCatalog(connection))[0].location_count, 2);
  assert.ok(!connection.calls.includes('institutes'));
});
test('only a missing RPC uses permitted name-only rows, including short server pages', async () => {
  const connection = client({ rpcError: { code: 'PGRST202' } });
  assert.deepEqual(await fetchInstituteCatalog(connection), [{ institute_id: 'a', full_name: 'First' }, { institute_id: 'b', full_name: 'Second' }]);
  assert.equal(connection.calls.filter(table => table === 'institutes').length, 3);
});
for (const code of ['42501', 'PGRST301', '500', '42883']) test(`${code} does not fall back around an access or service failure`, async () => {
  const connection = client({ rpcError: { code } });
  await assert.rejects(fetchInstituteCatalog(connection));
  assert.ok(!connection.calls.includes('institutes'));
});
for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator']) test(`${role} cannot use the compatibility directory path`, async () => {
  const connection = client({ role, rpcError: { code: 'PGRST202' } });
  await assert.rejects(fetchInstituteCatalog(connection));
  assert.ok(!connection.calls.includes('checkit_admin_institutes'));
  assert.ok(!connection.calls.includes('institutes'));
});
test('unfinished or revoked sign-in cannot use the compatibility path', async () => {
  const connection = client({ ready: false, rpcError: { code: 'PGRST202' } });
  await assert.rejects(fetchInstituteCatalog(connection));
  assert.ok(!connection.calls.includes('institutes'));
});

const navigation = ['a', 'b'].map(id => ({ id, areas: [{ id: `area-${id}`, collegeName: 'Library', buildings: [{ id: `building-${id}` }] }] }));
test('analytics contains only the selected institute through its nested routes', () => {
  assert.deepEqual(selectedInstituteNavigation(navigation, { instituteOrAreaId: 'a' }).map(row => row.id), ['a']);
  assert.deepEqual(selectedInstituteNavigation(navigation, { instituteOrAreaId: 'area-b', buildingId: 'building-b' }).map(row => row.id), ['b']);
});
test('unknown and ambiguous old routes never show all institutes or guess the first', () => {
  assert.deepEqual(selectedInstituteNavigation(navigation, { instituteOrAreaId: 'missing' }), []);
  assert.deepEqual(selectedInstituteNavigation(navigation, { instituteOrAreaId: 'library' }), []);
  assert.deepEqual(selectedInstituteNavigation(navigation, { instituteOrAreaId: 'library', buildingId: 'building-b' }).map(row => row.id), ['b']);
});

const previewMetadata = ['Library', 'Arts', 'Canyon', 'Library'].map((name, index) => ({ id: String(index), sensor_id: String(index), institute_id: 'a', name, area_name: name }));
previewMetadata.push({ id: 'private', sensor_id: 'private', institute_id: 'other', name: 'Other institute area', area_name: 'Other institute area' });
test('missing count service can enrich permitted cards from fully paginated location metadata', async () => {
  const connection = client({ rpcError: { code: 'PGRST202' }, metadata: previewMetadata });
  const rows = await fetchInstituteCatalog(connection);
  assert.deepEqual(rows[0].area_names, ['Arts', 'Canyon', 'Library']);
  assert.ok(rows[0].area_count >= 3);
  assert.equal(rows[1].area_count, 0);
  assert.deepEqual(rows[1].area_names, []);
  assert.ok(!JSON.stringify(rows).includes('Other institute area'));
});
test('optional previews preserve authoritative counts instead of replacing them with visible name counts', async () => {
  const rows = await fetchInstituteCatalog(client({ metadata: previewMetadata }));
  assert.equal(rows[0].area_count, 1);
  assert.equal(rows[0].location_count, 2);
  assert.deepEqual(rows[0].area_names, ['Arts', 'Canyon', 'Library']);
});
test('unavailable preview metadata leaves unknown counts absent', async () => {
  const rows = await fetchInstituteCatalog(client({ rpcError: { code: 'PGRST202' } }));
  assert.equal(rows[0].area_count, undefined);
  assert.equal(rows[0].area_names, undefined);
  assert.equal(rows[0].location_count, undefined);
});
