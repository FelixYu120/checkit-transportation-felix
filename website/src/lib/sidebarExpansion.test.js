import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
import { PortalProfileContext } from './portalProfile.js';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const reactUrl = import.meta.resolve('react');
const routerUrl = import.meta.resolve('react-router-dom');
const source = await readFile(new URL('../components/admin/navigation/Sidebar.jsx', import.meta.url), 'utf8');
const transportation = !source.includes('getAdminRoomPath');
const routesSource = (await readFile(new URL('../components/admin/routing/AdminRouteUtils.jsx', import.meta.url), 'utf8'))
  .replace("'../data/InstituteNames.js'", JSON.stringify(new URL('../components/admin/data/InstituteNames.js', import.meta.url).href));
const routes = await import(asModule(routesSource));
const fixtures = ['a', 'b'].map(id => ({
  id, instituteName: `Institute ${id.toUpperCase()}`,
  areas: [{ id: `area-${id}`, collegeName: `Area ${id.toUpperCase()}`, name: `Area ${id.toUpperCase()}`,
    buildings: [{ id: `building-${id}`, name: `Building ${id.toUpperCase()}`, floors: [{ id: 1, rooms: [{ id: `room-${id}`, slug: `room-${id}`, name: `Room ${id.toUpperCase()}` }] }] }],
    corridors: [{ id: `sensor-${id}`, name: `Corridor ${id.toUpperCase()}` }],
  }],
}));
globalThis.__sidebarExpansionFixture = fixtures;
const transformed = await transformWithEsbuild(source, 'Sidebar.jsx', { loader: 'jsx', jsx: 'transform' });
const code = transformed.code.replace(/(import\s+([\s\S]*?)\s+from\s*)['"]([^'"]+)['"]/g, (_match, prefix, clause, specifier) => {
  let target;
  if (specifier.includes('CustomerBanner')) target = asModule('export default ()=>null;');
  else if (specifier === 'react') target = reactUrl;
  else if (specifier === 'react-router-dom') target = routerUrl;
  else if (specifier.includes('AdminRouteUtils')) target = asModule(routesSource);
  else if (specifier.includes('selectedInstitute')) target = new URL('./selectedInstitute.js', import.meta.url).href;
  else if (specifier.includes('portalProfile')) target = new URL('./portalProfile.js', import.meta.url).href;
  else if (specifier.includes('SupabaseClients')) target = asModule('export default {};');
  else if (specifier.includes('SidebarData')) target = asModule(`export const fetchCampusNavigation=async()=>{globalThis.__sidebarDirectoryLoads=(globalThis.__sidebarDirectoryLoads||0)+1;return globalThis.__sidebarExpansionFixture;};
    export const filterCampusNavigation=rows=>rows;export const getSearchTokens=value=>value.trim()?value.trim().split(' '):[];
    export const formatSidebarBuildingName=value=>value;`);
  else if (specifier.endsWith('.css')) target = asModule('export default new Proxy({}, {get:(_,key)=>String(key)});');
  else if (specifier === 'lucide-react') target = asModule(`import React from ${JSON.stringify(reactUrl)};` + clause.match(/\{([^}]+)\}/)[1].split(',')
    .map(name => `export const ${name.trim()}=()=>React.createElement('span',{'aria-hidden':true});`).join(''));
  else throw new Error('Unexpected sidebar import');
  return prefix + JSON.stringify(target);
});
const { default: Sidebar } = await import(asModule(code));
let root, router;
const link = name => [...document.querySelectorAll('a')].find(node => (node.getAttribute('aria-label') || node.textContent.trim()) === name);
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await act(async () => new Promise(resolve => setTimeout(resolve, 5)));
  }
  assert.fail('Sidebar did not settle: ' + document.body.textContent);
}
async function mount(path = routes.getAdminCollegePath('a'), role = 'checkit_admin') {
  globalThis.__sidebarDirectoryLoads = 0;
  root = createRoot(document.getElementById('root'));
  const paths = transportation ? ['/dashboard/institute/:collegeId', '/dashboard/institute/:collegeId/area/:buildingId', '/dashboard/institute/:collegeId/corridors/:floorId']
    : ['/dashboard/:collegeId', '/dashboard/:collegeId/:buildingId', '/dashboard/:collegeId/:buildingId/:floorId', '/dashboard/:collegeId/:buildingId/:floorId/:roomId'];
  router = createMemoryRouter(paths.map(path => ({ path, element: React.createElement(Sidebar) })), { initialEntries: [path] });
  await act(async () => root.render(React.createElement(PortalProfileContext.Provider, { value: { id: 'current', role, assigned_institute: 'a' } }, React.createElement(RouterProvider, { router }))));
  await until(() => link('Institute A') || link('Institute B'));
}
async function click(name) {
  assert.ok(link(name), `Missing ${name}`);
  await act(async () => link(name).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
}
afterEach(async () => { if (root) await act(async () => root.unmount()); router?.dispose(); root = null; router = null; });
after(() => dom.window.close());

test('institute names collapse and reopen their children without losing overview navigation', async () => {
  await mount();
  assert.ok(link('Area A'));
  await click('Institute A');
  assert.equal(link('Area A'), undefined);
  assert.equal(link('Institute A').getAttribute('aria-expanded'), 'false');
  await click('Institute A');
  await until(() => link('Area A'));
  assert.equal(link('Institute A').getAttribute('aria-expanded'), 'true');
  assert.equal(link('Institute B'), undefined, 'other institutes are outside the selected workspace');
  await act(async () => router.navigate(routes.getAdminCollegePath('b')));
  await until(() => link('Area B'));
  assert.equal(link('Institute A'), undefined);
  assert.equal(router.state.location.pathname, routes.getAdminCollegePath('b'));
  await click('Institute B');
  assert.equal(link('Area B'), undefined);
});
test('area names toggle their descendants, including after navigating into the area', async () => {
  await mount();
  const tree = document.querySelector('.navigationTree');
  tree.scrollTop = 70;
  await click('Area A');
  assert.equal(document.querySelector('.navigationTree'), tree, 'the same location list stays mounted');
  assert.equal(tree.scrollTop, 70, 'scroll position is preserved');
  const child = transportation ? 'Corridor A' : 'Building A';
  await until(() => link(child));
  const current = router.state.location.pathname;
  await click('Area A');
  assert.equal(link(child), undefined);
  assert.equal(router.state.location.pathname, current);
  assert.equal(globalThis.__sidebarDirectoryLoads, 1, 'area selection does not reload the directory');
  await click('Area A');
  await until(() => link(child));
});
if (!transportation) test('building and floor names toggle the floor and room lists', async () => {
  await mount();
  await click('Area A');
  await until(() => link('Building A'));
  await click('Building A');
  await until(() => link('Floor 1'));
  await click('Building A');
  assert.equal(link('Floor 1'), undefined);
  await click('Building A');
  await until(() => link('Floor 1'));
  await click('Floor 1');
  await until(() => link('Room A'));
  await click('Floor 1');
  assert.equal(link('Room A'), undefined);
  await click('Floor 1');
  assert.ok(link('Room A'));
});


test('clicking an open area from a child page selects its overview and still collapses it', async () => {
  await mount();
  await click('Area A');
  if (transportation) {
    await until(() => link('Corridor A'));
    await click('Corridor A');
  } else {
    await until(() => link('Building A'));
    await click('Building A');
    await until(() => link('Floor 1'));
    await click('Floor 1');
  }
  await until(() => link('Area A'));
  await click('Area A');
  await until(() => link('Area A')?.getAttribute('aria-expanded') === 'false');
  const expected = transportation ? routes.getAdminAreaPath('a', 'area-a') : routes.getAdminCollegePath('area-a');
  assert.equal(router.state.location.pathname, expected);
  assert.equal(globalThis.__sidebarDirectoryLoads, 1);
});


test('CheckIt admins return to the institute directory through a back link', async () => {
  await mount();
  assert.equal(link('Back to system admin').getAttribute('href'), '/institutes');
  assert.equal(link('Back to system admin').textContent.trim(), '', 'the back link is icon-only');
  assert.equal(link('Institute B'), undefined);
});
for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator']) test(`${role} has no institute-directory back link`, async () => {
  await mount(undefined, role);
  assert.equal(link('Back to system admin'), undefined);
  assert.equal(link('Institute B'), undefined);
});
