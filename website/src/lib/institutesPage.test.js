import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
import { PortalProfileContext } from './portalProfile.js';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const reactUrl = import.meta.resolve('react');
const routerUrl = import.meta.resolve('react-router-dom');
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const state = { calls: 0, failure: null, gate: null, role: 'checkit_admin', metadata: null };
const rows = [{ institute_id: 'a', full_name: 'First Campus', area_count: 2, location_count: 3, location_label: 'Rooms' },
  { institute_id: 'b', full_name: 'Empty Campus', area_count: 0, location_count: 0, location_label: 'Rooms' }];
globalThis.__institutesPageClient = {
  auth: { getUser: async () => ({ data: { user: { id: 'current' } } }) },
  from(table) {
    let offset = 0;
    const query = { range(start) { offset = start; return query; }, select() { return query; }, eq() { return query; }, order() { return query; },
      maybeSingle: async () => ({ data: { id: 'current', role: state.role, assigned_institute: 'a' } }),
      then(resolve) {
        return Promise.resolve(table === 'institutes'
          ? { data: rows.slice(offset, offset + 1000).map(({ institute_id, full_name }) => ({ institute_id, full_name })) }
          : state.metadata ? { data: state.metadata.slice(offset, offset + 1000) } : { error: { code: '42501' } }).then(resolve);
      } };
    return query;
  },
  rpc: async name => {
    if (name === 'portal_account_ready') return { data: true };
    assert.equal(name, 'checkit_admin_institutes'); state.calls++;
    if (state.gate) await state.gate;
    return { data: rows, error: state.failure };
  },
};
const routeSource = (await readFile(new URL('../components/admin/routing/AdminRouteUtils.jsx', import.meta.url), 'utf8'))
  .replace("'../data/InstituteNames.js'", JSON.stringify(new URL('../components/admin/data/InstituteNames.js', import.meta.url).href));
async function component(file) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const { code } = await transformWithEsbuild(source, file, { loader: 'jsx', jsx: 'transform' });
  return (await import(asModule(code.replace(/(import\s+([\s\S]*?)\s+from\s*)['"]([^'"]+)['"]/g, (_match, prefix, clause, specifier) => {
    let target;
    if (specifier === 'react') target = reactUrl;
    else if (specifier === 'react-router-dom') target = routerUrl;
    else if (specifier.includes('instituteCatalog')) target = new URL('./instituteCatalog.js', import.meta.url).href;
    else if (specifier.includes('portalProfile')) target = new URL('./portalProfile.js', import.meta.url).href;
    else if (specifier.includes('InstituteNames')) target = new URL('../components/admin/data/InstituteNames.js', import.meta.url).href;
    else if (specifier.includes('AdminRouteUtils')) target = asModule(routeSource);
    else if (specifier.includes('SupabaseClients')) target = asModule('export default globalThis.__institutesPageClient;');
    else if (specifier.endsWith('.css')) target = asModule('export default new Proxy({}, {get:(_,key)=>String(key)});');
    else if (specifier === 'lucide-react') target = asModule(`import React from ${JSON.stringify(reactUrl)};` + clause.match(/\{([^}]+)\}/)[1].split(',').map(name => `export const ${name.trim()}=()=>React.createElement('span',{'aria-hidden':true});`).join(''));
    else if (specifier.includes('NotificationBell') || specifier.includes('ProfileDropdown')) target = asModule('export default ()=>null;');
    else throw new Error('Unexpected Institutes import: ' + specifier);
    return prefix + JSON.stringify(target);
  })))).default;
}
const InstitutesPage = await component('../components/admin/pages/InstitutesPage.jsx');
const AdminHeader = await component('../components/Header/AdminHeader.jsx');
let root;
async function render(role = 'checkit_admin') {
  state.role = role;
  if (!root) root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ['/institutes'] },
    React.createElement(PortalProfileContext.Provider, { value: { id: 'current', role } },
      React.createElement(React.Fragment, null, React.createElement(AdminHeader), React.createElement(InstitutesPage))))));
}
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await act(async () => new Promise(resolve => setTimeout(resolve, 5)));
  }
  assert.fail('Institutes page did not settle');
}
afterEach(async () => {
  if (root) await act(async () => root.unmount()); root = null;
  Object.assign(state, { calls: 0, failure: null, gate: null, role: 'checkit_admin', metadata: null });
});
after(() => dom.window.close());
test('CheckIt admin uses a single Analytics tab with searchable institute cards', async () => {
  await render();
  await until(() => document.querySelectorAll('.card').length === 2);
  assert.equal(document.querySelector('nav a[href="/institutes"]'), null, 'no separate Institutes tab');
  assert.equal([...document.querySelectorAll('nav a')].find(link => link.textContent.includes('Analytics')).getAttribute('aria-current'), 'page');
  assert.equal(document.querySelector('h1').textContent, 'All locations');
  assert.equal(document.querySelector('input[type="search"]').getAttribute('aria-label'), 'Search locations');
  assert.equal(document.querySelector('.count').textContent, '2 locations');
  assert.match(document.querySelector('.grid').textContent, /Empty Campus/);
  assert.deepEqual([...document.querySelectorAll('.metrics dd')].map(node => node.textContent), ['2', '3', '0', '0']);
  const firstLink = document.querySelector('.card').getAttribute('href');
  assert.ok(firstLink.endsWith('/a'));
  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Empty');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(document.querySelectorAll('.card').length, 1);
  assert.match(document.querySelector('.grid').textContent, /Empty Campus/);
});
for (const role of ['admin', 'viewer', 'field_operator', 'checkit_field_operator', 'user']) test(`${role} has no Institutes tab or overview data request`, async () => {
  await render(role);
  assert.equal(document.querySelector('nav a[href="/institutes"]'), null);
  assert.equal(document.querySelector('#institutes-title'), null);
  assert.equal(state.calls, 0);
});
test('a rejected overview request shows an error without retaining institute cards', async () => {
  state.failure = new Error('Denied');
  await render();
  await until(() => document.querySelector('[role="alert"]'));
  assert.equal(document.querySelector('.card'), null);
});
test('a late overview response cannot repopulate a demoted account', async () => {
  let release;
  state.gate = new Promise(resolve => { release = resolve; });
  await render();
  await render('admin');
  await act(async () => release());
  assert.equal(document.querySelector('.card'), null);
  assert.equal(document.querySelector('nav a[href="/institutes"]'), null);
});


test('a missing count endpoint still lists permitted institute names without invented zero counts', async () => {
  state.failure = { code: 'PGRST202' };
  await render();
  await until(() => document.querySelectorAll('.card').length === 2);
  assert.match(document.querySelector('.grid').textContent, /First Campus/);
  assert.equal(document.querySelector('.metrics'), null);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test('cards preview only their own area names and retain concise presentation', async () => {
  state.metadata = [{ id: 'area-a', sensor_id: 'sensor-a', institute_id: 'a', name: 'Library', area_name: 'Library' },
    { id: 'area-b', sensor_id: 'sensor-b', institute_id: 'b', name: 'Canyon', area_name: 'Canyon' }];
  await render();
  await until(() => document.querySelectorAll('.areaPreview').length === 2);
  const cards = [...document.querySelectorAll('.card')];
  assert.match(cards[0].textContent, /Library/);
  assert.ok(!cards[0].textContent.includes('Canyon'));
  assert.match(cards[1].textContent, /Canyon/);
  assert.equal(document.querySelector('.product'), null);
  assert.ok(!document.body.textContent.includes('Open institute'));
  assert.equal(document.querySelector('.refresh'), null);
});
