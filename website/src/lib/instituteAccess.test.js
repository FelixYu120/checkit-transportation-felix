import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { fetchInstituteAccess, scopeInstituteRows } from './instituteAccess.js';

const profiles = (role, institute = 'a') => ({
  auth: { getUser: async () => ({ data: { user: { id: 'person', user_metadata: { role: 'checkit_admin' } } } }) },
  from: () => ({ select() { return this; }, eq() { return this; },
    maybeSingle: async () => ({ data: { id: 'person', role, assigned_institute: institute } }) }),
});

for (const role of ['admin', 'viewer', 'user', 'field_operator', 'checkit_field_operator']) {
  test(`${role} remains in one institute despite a forged admin metadata claim`, async () => {
    const access = await fetchInstituteAccess(profiles(role));
    assert.equal(access.global, false);
    assert.deepEqual(scopeInstituteRows(access, [{ institute_id: 'a' }, { institute_id: 'b' }]), [{ institute_id: 'a' }]);
  });
}
test('only a current CheckIt admin profile allows multiple institutes without reassignment', async () => {
  const client = profiles('checkit_admin', null);
  const access = await fetchInstituteAccess(client);
  const rows = [{ institute_id: 'a' }, { institute_id: 'b' }, { institute_id: '' }];
  assert.deepEqual(scopeInstituteRows(access, rows), rows.slice(0, 2));
  client.from = profiles('admin', 'a').from;
  assert.equal((await fetchInstituteAccess(client)).global, false, 'a subsequent lookup observes demotion');
});
test('unknown roles, revoked assignments and unconfirmed identities fail closed', async () => {
  for (const role of ['unknown', 'checkit_admin_typo', 'CheckIt Admin']) await assert.rejects(fetchInstituteAccess(profiles(role)));
  await assert.rejects(fetchInstituteAccess(profiles('admin', null)));
  const client = profiles('checkit_admin');
  client.auth.getUser = async () => ({ data: {}, error: new Error('Expired session') });
  await assert.rejects(fetchInstituteAccess(client));
});

// Exercise the actual sidebar query/formatting code without browser auth setup.
const moduleUrl = text => `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
const routeSource = readFileSync(new URL('../components/admin/routing/AdminRouteUtils.jsx', import.meta.url), 'utf8')
  .replace("'../data/InstituteNames.js'", JSON.stringify(new URL('../components/admin/data/InstituteNames.js', import.meta.url).href));
const navSource = readFileSync(new URL('../components/admin/navigation/SidebarData.jsx', import.meta.url), 'utf8')
  .replace('"../routing/AdminRouteUtils"', JSON.stringify(moduleUrl(routeSource)))
  .replace("'../data/InstituteNames.js'", JSON.stringify(new URL('../components/admin/data/InstituteNames.js', import.meta.url).href))
  .replace("'../../../lib/instituteAccess.js'", JSON.stringify(new URL('./instituteAccess.js', import.meta.url).href))
  .replace("'../data/SensorNames.js'", JSON.stringify(new URL('../components/admin/data/SensorNames.js', import.meta.url).href))
  .replace('import { fetchSensorDirectory } from "../data/SensorDirectoryData";', 'const fetchSensorDirectory = async client => client.directory;');
const { fetchCampusNavigation, formatCampusNavigation } = await import(moduleUrl(navSource));
const institutes = [{ institute_id: 'a', full_name: 'First' }, { institute_id: 'b', full_name: 'Second' }, { institute_id: 'empty', full_name: 'Empty' }];
const locations = ['a', 'b'].map((institute_id, index) => ({ id: `area-${index}`, name: 'Library', institute_id,
  buildings: [{ id: `building-${index}`, name: 'Main', rooms: [] }],
  sensor_id: `sensor-${index}`, area_name: 'Library', corridor_name: 'Main' }));
function directoryClient(role) {
  const client = profiles(role);
  const profileRead = client.from;
  client.directory = { institutes, sensors: locations };
  client.from = table => table === 'profile' ? profileRead(table) : {
    select() { return this; }, eq() { return this; },
    then(resolve) { return Promise.resolve({ data: table === 'institutes' ? institutes : locations }).then(resolve); },
  };
  return client;
}
test('sidebar retains all admin institutes, including empty ones, and filters non-admin responses', async () => {
  const admin = await fetchCampusNavigation(directoryClient('checkit_admin'));
  assert.deepEqual(admin.map(row => row.id), ['a', 'b', 'empty']);
  assert.equal(admin[2].areas.length, 0);
  const local = await fetchCampusNavigation(directoryClient('admin'));
  assert.deepEqual(local.map(row => row.id), ['a']);
});
test('duplicate location names remain in their own institute with distinct route IDs', () => {
  const navigation = formatCampusNavigation(institutes, locations);
  if (navigation[0].areas[0].buildings) {
    assert.notEqual(navigation[0].areas[0].id, navigation[1].areas[0].id);
    assert.notEqual(navigation[0].areas[0].buildings[0].id, navigation[1].areas[0].buildings[0].id);
  } else {
    assert.notEqual(navigation[0].areas[0].corridors[0].id, navigation[1].areas[0].corridors[0].id);
  }
});
