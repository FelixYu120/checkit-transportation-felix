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
const { MemoryRouter, Routes, Route } = await import('react-router-dom');
const reactUrl = import.meta.resolve('react');
const routerUrl = import.meta.resolve('react-router-dom');
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const originalTeam = [{ id: 'system-a', full_name: 'Alice Admin', email: 'alice@example.test', role: 'checkit_admin' }, { id: 'system-b', full_name: 'Ben Admin', email: 'ben@example.test', role: 'checkit_admin' }];
const team = globalThis.__systemAdminTeamFixture = { members: originalTeam.map(member => ({ ...member })), failure: null, gate: null, calls: 0, reviews: [], removals: [], reviewError: null, removalError: null, removalGate: null };
const ops = { statusCalls: [], error: null, gate: null, details: null, saves: [], activities: [], activityCalls: [], activityGate: null, activityModuleGate: null };
const orgInvites = globalThis.__organizationInvitesFixture = { calls: [], gate: null, setupError: null, failures: {}, pending: [], resends: [], revocations: [], revokeError: null, pendingError: null };
const lifecycle = { enabled: false, reviews: [], calls: [], error: null, gate: null };
const invitations = globalThis.__systemAdminInvitesFixture = { calls: [], error: null, gate: null };
const creation = { calls: [], error: null, gate: null };
const removal = { reviews: [], calls: [], reviewError: null, error: null, gate: null, reviewGate: null };
const state = { calls: 0, failure: null, gate: null, role: 'checkit_admin', metadata: null };
const originalRows = [{ institute_id: 'a', full_name: 'First Campus', area_count: 2, location_count: 3, location_label: 'Rooms' },
  { institute_id: 'b', full_name: 'Empty Campus', area_count: 0, location_count: 0, location_label: 'Rooms' }];
const rows = originalRows.map(row => ({ ...row }));
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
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
  rpc: async (name, input) => {
    if (name === 'system_admin_institute_removal_status') {
      removal.reviews.push(input);
      if (removal.reviewGate) await removal.reviewGate;
      if (removal.reviewError) return { error: removal.reviewError };
      const row = rows.find(row => row.institute_id === input.target_institute);
      if (!row) return { error: { code: 'P0002' } };
      const blockers = row.area_count ? ['locations'] : [];
      return { data: { institute_id: row.institute_id, confirmation_name: row.full_name, version: 'version-' + row.institute_id, blockers, can_remove: blockers.length === 0 } };
    }
    if (name === 'remove_system_admin_institute') {
      removal.calls.push(input);
      if (removal.gate) await removal.gate;
      if (removal.error) return { error: removal.error };
      const index = rows.findIndex(row => row.institute_id === input.target_institute);
      if (index >= 0) rows.splice(index, 1);
      return { data: { institute_id: input.target_institute, removed: true } };
    }
    if (name === 'create_system_admin_institute') {
      creation.calls.push(input);
      if (creation.gate) await creation.gate;
      if (creation.error) return { error: creation.error };
      const data = { institute_id: input.organization_slug, full_name: input.organization_name, area_count: 0, location_count: 0, location_label: 'Rooms' };
      rows.push(data);
      return { data };
    }
    if (name === 'system_admin_member_status') {
      const member = [...team.members, {id:'ordinary',full_name:'Ordinary Member',email:'ordinary@example.test',role:'admin',suspended_at:null}].find(member => member.id === input.target_profile_id);
      return { data: {...member,confirmation_name:member.full_name,version:'member-version',suspended_at:member.suspended_at||null,is_self:member.id==='current'} };
    }
    if (name === 'set_system_admin_member_suspended') {
      ops.statusCalls.push(input); if(ops.gate)await ops.gate;if(ops.error)return {error:ops.error};
      const member = team.members.find(member=>member.id===input.target_profile_id)||{id:'ordinary',full_name:'Ordinary Member',email:'ordinary@example.test',role:'admin'};
      member.suspended_at=input.suspend?'2026-12-21T12:00:00Z':null;
      return {data:{...member,confirmation_name:member.full_name,version:'new-member-version',is_self:false}};
    }
    if (name === 'system_admin_organization_details') return {data:ops.details||{institute_id:input.target_institute,full_name:'First Campus',commercial:{},contacts:[],onboarding_status:'not_started',version:'0',area_count:2,location_count:3,device_count:2,location_label:'Rooms',members:[{id:'ordinary',full_name:'Ordinary Member',email:'ordinary@example.test',role:'admin',suspended_at:null}]}};
    if (name === 'save_system_admin_organization_details' || name === 'save_system_admin_organization_commercial') {
      ops.saves.push(input);if(ops.gate)await ops.gate;if(ops.error)return {error:ops.error};
      ops.details={institute_id:input.target_institute,full_name:'First Campus',commercial:input.commercial||{},contacts:input.contacts,onboarding_status:input.onboarding_status,version:'1',members:[],area_count:2,location_count:3,device_count:2};
      return {data:ops.details};
    }
    if (name === 'system_admin_activity') {
      ops.activityCalls.push(input);if(ops.activityGate)await ops.activityGate;if(ops.error)return {error:ops.error};
      return {data:{entries:input.before_key?[]:ops.activities,next_cursor:null,auth_history_available:true,auth_history_has_records:true}};
    }
    if (name === 'system_admin_organization_directory') return lifecycle.enabled ? { data: rows.map(row => ({ ...row, archived_at: row.archived_at || null })) } : { error: { code: 'PGRST202' } };
    if (name === 'system_admin_institute_lifecycle_status') {
      lifecycle.reviews.push(input); const row = rows.find(row => row.institute_id === input.target_institute);
      return { data: { institute_id: row.institute_id, confirmation_name: row.full_name, version: 'archive-version', archived_at: row.archived_at || null } };
    }
    if (name === 'set_system_admin_institute_archived') {
      lifecycle.calls.push(input); if(lifecycle.gate) await lifecycle.gate; if(lifecycle.error) return { error: lifecycle.error };
      const row = rows.find(row => row.institute_id === input.target_institute); row.archived_at = input.archive ? '2026-12-21T12:00:00Z' : null;
      return { data: { institute_id: row.institute_id, full_name: row.full_name, archived: input.archive } };
    }
    if (name === 'portal_account_ready') return { data: true };
    assert.equal(name, 'checkit_admin_institutes'); state.calls++;
    if (state.gate) await state.gate;
    return { data: rows, error: state.failure };
  },
};
const routeSource = (await readFile(new URL('../components/admin/routing/AdminRouteUtils.jsx', import.meta.url), 'utf8'))
  .replace("'../data/InstituteNames.js'", JSON.stringify(new URL('../components/admin/data/InstituteNames.js', import.meta.url).href));
async function component(file) {
  let source = await readFile(new URL(file, import.meta.url), 'utf8');
  if (file.endsWith('TeamGroups.jsx')) source += '\nexport default { GroupDropdown, ScopeLocationPicker };';
  const { code } = await transformWithEsbuild(source, file, { loader: 'jsx', jsx: 'transform' });
  return (await import(asModule(code.replace(/(import\s+([\s\S]*?)\s+from\s*)['"]([^'"]+)['"]/g, (_match, prefix, clause, specifier) => {
    let target;
    if (specifier === 'react') target = reactUrl;
    else if (specifier === 'react-dom') target = import.meta.resolve('react-dom');
    else if (specifier.endsWith('.css')) target = asModule('export default new Proxy({}, {get:(_,key)=>String(key)});');
    else if (specifier.includes('DashboardLoadingBoundary')) target = asModule('export default globalThis.__systemLoadingBoundary;');
    else if (specifier.includes('LoadingIndicator')) target = asModule('export default globalThis.__systemLoadingIndicator;');
    else if (specifier === 'react-router-dom') target = routerUrl;
    else if (specifier.includes('RevokeOrganizationInvitationDialog')) target = asModule('export default globalThis.__revokeOrganizationInvitationDialog;');
    else if (specifier.includes('InviteOrganizationMembersDialog')) target = asModule('export default globalThis.__inviteOrganizationMembersDialog;');
    else if (specifier.includes('TeamGroups')) target = asModule('export const GroupDropdown=globalThis.__orgInvitePickers.GroupDropdown; export const ScopeLocationPicker=globalThis.__orgInvitePickers.ScopeLocationPicker;');
    else if (specifier.includes('OrganizationInvitations')) target = asModule(`
      export const fetchOrganizationInvitations=async()=>{const fixture=globalThis.__organizationInvitesFixture;if(fixture.pendingError)throw fixture.pendingError;return fixture.pending.map(entry=>({...entry}));};
      export const resendOrganizationInvitation=async(_client,id,invitation)=>{const fixture=globalThis.__organizationInvitesFixture;fixture.resends.push({id,memberId:invitation.id});if(fixture.gate)await fixture.gate;return {ok:true};};
      export const revokeOrganizationInvitation=async(_client,id,invitation,email)=>{const fixture=globalThis.__organizationInvitesFixture;fixture.revocations.push({id,memberId:invitation.id,email});if(fixture.gate)await fixture.gate;if(fixture.revokeError)throw fixture.revokeError;fixture.pending=fixture.pending.map(entry=>entry.id===invitation.id?{...entry,status:'revoked'}:entry);return {id:invitation.id,status:'revoked'};};
      export const fetchOrganizationInvitationSetup=async(_client,id)=>{const fixture=globalThis.__organizationInvitesFixture;if(fixture.setupError)throw fixture.setupError;return {organization:{institute_id:id,full_name:'First Campus'},roles:[{value:'custom:viewer',label:'Viewer'},{value:'admin',label:'Admin'}],groups:[],locations:[],canGrantAll:true};};
      export const inviteOrganizationMember=async(_client,id,options)=>{const fixture=globalThis.__organizationInvitesFixture;fixture.calls.push({id,...options});if(fixture.gate)await fixture.gate;if(fixture.failures[options.email])throw new Error(fixture.failures[options.email]);return {ok:true,email:options.email,role:'field_operator'};};`);
    else if (specifier.includes('OrganizationCommercialFields')) target = asModule('export default globalThis.__organizationCommercialFields;');
    else if (specifier.includes('organizationCommercial.js')) target = new URL('./organizationCommercial.js', import.meta.url).href;
    else if (specifier.includes('systemAdminOperations')) target = new URL('./systemAdminOperations.js', import.meta.url).href;
    else if (specifier.includes('MemberStatusDialog')) target = asModule('export default globalThis.__memberStatusDialog;');
    else if (specifier.includes('OrganizationDetailsPanel')) target = asModule('export default globalThis.__organizationDetailsPanel;');
    else if (specifier.includes('organizationLifecycle')) target = new URL('./organizationLifecycle.js', import.meta.url).href;
    else if (specifier.includes('OrganizationLifecycleDialog')) target = asModule('export default globalThis.__organizationLifecycleDialog;');
    else if (specifier.includes('InviteSystemAdminDialog')) target = asModule('export default globalThis.__inviteSystemAdminDialog;');
    else if (specifier.includes('TeamManagement')) target = new URL('../components/admin/team/TeamManagement.js', import.meta.url).href;
    else if (specifier.includes('instituteCatalog')) target = new URL('./instituteCatalog.js', import.meta.url).href;
    else if (specifier.includes('RemoveOrganizationDialog')) target = asModule('export default globalThis.__removeOrganizationDialog;');
    else if (specifier.includes('organizationRemoval')) target = new URL('./organizationRemoval.js', import.meta.url).href;
    else if (specifier.includes('organizationCreation')) target = new URL('./organizationCreation.js', import.meta.url).href;
    else if (specifier.includes('portalProfile')) target = new URL('./portalProfile.js', import.meta.url).href;
    else if (specifier.includes('InstituteNames')) target = new URL('../components/admin/data/InstituteNames.js', import.meta.url).href;
    else if (specifier.includes('AdminRouteUtils')) target = asModule(routeSource);
    else if (specifier.includes('RemoveSystemAdminDialog')) target = asModule('export default globalThis.__removeSystemAdminDialog;');
    else if (specifier.includes('SystemAdminData')) target = asModule(`
      export const fetchSystemAdminInvitationSetup=async()=>({institutions:[{institute_id:'a',full_name:'First Campus'}],assignedInstitute:'a'});
      export const inviteSystemAdmin=async(_client,options)=>{const state=globalThis.__systemAdminInvitesFixture;state.calls.push(options);if(state.gate)await state.gate;if(state.error)throw state.error;return {ok:true,role:'checkit_admin'};};
      export const fetchSystemAdminMembers=async()=>{const state=globalThis.__systemAdminTeamFixture;state.calls++;if(state.gate)await state.gate;if(state.failure)throw state.failure;return state.members;};
      export const reviewSystemAdminRemoval=async(_client,id)=>{const state=globalThis.__systemAdminTeamFixture;state.reviews.push(id);if(state.reviewError)throw state.reviewError;const member=state.members.find(member=>member.id===id);if(!member)throw new Error('Member unavailable');return {...member,confirmation_name:member.full_name||member.email};};
      export const removeSystemAdminMember=async(_client,review,confirmation)=>{const state=globalThis.__systemAdminTeamFixture;state.removals.push({id:review.id,confirmation});if(state.removalGate)await state.removalGate;if(state.removalError)throw state.removalError;state.members=state.members.filter(member=>member.id!==review.id);return {ok:true,removed:true,memberId:review.id};};`);
    else if (specifier.includes('ProfileAvatar')) target = asModule(`import React from ${JSON.stringify(reactUrl)};export default ()=>React.createElement('span');`);
    else if (specifier.includes('signOut.js')) target = asModule('export const signOutAccount=async()=>({remoteSignedOut:true});');
    else if (specifier.includes('portalExit.js')) target = asModule('export const clearPortalCache=()=>{};');
    else if (specifier.includes('portalAccess.js')) target = asModule('export const clearPromiStorage=()=>{};');
    else if (specifier.includes('SupabaseClients')) target = asModule('export default globalThis.__institutesPageClient;');
    else if (specifier === 'lucide-react') target = asModule(`import React from ${JSON.stringify(reactUrl)};` + clause.match(/\{([^}]+)\}/)[1].split(',').map(name => `export const ${name.trim()}=()=>React.createElement('span',{'aria-hidden':true});`).join(''));
    else if (specifier.includes('NotificationBell') || specifier.includes('ProfileDropdown')) target = asModule('export default ()=>null;');
    else throw new Error('Unexpected Institutes import: ' + specifier);
    return prefix + JSON.stringify(target);
  })))).default;
}
const NewOrganizationPage = await component('../components/admin/pages/NewOrganizationPage.jsx');
globalThis.__removeOrganizationDialog = await component('../components/admin/pages/RemoveOrganizationDialog.jsx');
globalThis.__organizationLifecycleDialog = await component('../components/admin/pages/OrganizationLifecycleDialog.jsx');
globalThis.__inviteSystemAdminDialog = await component('../components/admin/team/InviteSystemAdminDialog.jsx');
globalThis.__memberStatusDialog = await component('../components/admin/team/MemberStatusDialog.jsx');
globalThis.__orgInvitePickers = await component('../components/admin/team/TeamGroups.jsx');
globalThis.__inviteOrganizationMembersDialog = await component('../components/admin/team/InviteOrganizationMembersDialog.jsx');
globalThis.__revokeOrganizationInvitationDialog = await component('../components/admin/team/RevokeOrganizationInvitationDialog.jsx');
globalThis.__organizationCommercialFields = await component('../components/admin/pages/OrganizationCommercialFields.jsx');
globalThis.__organizationDetailsPanel = await component('../components/admin/pages/OrganizationDetailsPanel.jsx');
const ActivityPage = await component('../components/admin/pages/SystemAdminActivityPage.jsx');
const createLazyActivityPage = () => React.lazy(async () => {
  if (ops.activityModuleGate) await ops.activityModuleGate;
  return { default: ActivityPage };
});
let LazyActivityPage = createLazyActivityPage();
const InstitutesPage = await component('../components/admin/pages/InstitutesPage.jsx');
globalThis.__removeSystemAdminDialog = await component('../components/admin/team/RemoveSystemAdminDialog.jsx');
const SystemAdminTeamPage = await component('../components/admin/team/SystemAdminTeamPage.jsx');
globalThis.__systemLoadingIndicator = await component('../components/admin/controls/LoadingIndicator.jsx');
globalThis.__systemLoadingBoundary = await component('../components/admin/layout/DashboardLoadingBoundary.jsx');
const SystemAdminLayout = await component('../components/admin/layout/SystemAdminLayout.jsx');
let root;
async function render(role = 'checkit_admin', path = '/institutes', returnTo = '/dashboard/ucsd') {
  state.role = role;
  if (!root) root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: [{ pathname: path, state: { returnTo } }] },
    React.createElement(PortalProfileContext.Provider, { value: { id: 'current', role } },
      React.createElement(Routes, null, React.createElement(Route, { path: '/institutes', element: React.createElement(SystemAdminLayout) }, React.createElement(Route, { index: true, element: React.createElement(InstitutesPage) }), React.createElement(Route, { path: 'archived', element: React.createElement(InstitutesPage, { archived: true }) }), React.createElement(Route, { path: 'activity', element: React.createElement(LazyActivityPage) }), React.createElement(Route, { path: 'team', element: React.createElement(SystemAdminTeamPage) }), React.createElement(Route, { path: 'new', element: React.createElement(NewOrganizationPage) })))))));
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
  LazyActivityPage = createLazyActivityPage();
  Object.assign(orgInvites, { calls: [], gate: null, setupError: null, failures: {}, pending: [], resends: [], revocations: [], revokeError: null, pendingError: null });
  Object.assign(ops, { statusCalls: [], error: null, gate: null, details: null, saves: [], activities: [], activityCalls: [], activityGate: null, activityModuleGate: null });
  Object.assign(lifecycle, { enabled: false, reviews: [], calls: [], error: null, gate: null });
  Object.assign(invitations, { calls: [], error: null, gate: null });
  Object.assign(creation, { calls: [], error: null, gate: null });
  rows.splice(0, rows.length, ...originalRows.map(row => ({ ...row })));
  Object.assign(removal, { reviews: [], calls: [], reviewError: null, error: null, gate: null, reviewGate: null });
  Object.assign(team, { members: originalTeam.map(member => ({ ...member })), calls: 0, failure: null, gate: null, reviews: [], removals: [], reviewError: null, removalError: null, removalGate: null });
  Object.assign(state, { calls: 0, failure: null, gate: null, role: 'checkit_admin', metadata: null });
});
after(() => dom.window.close());
test('system admin has organization, team, archive and activity navigation with searchable organization rows', async () => {
  await render();
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  assert.deepEqual([...document.querySelectorAll('nav a')].map(link => link.textContent), ['Organizations', 'Team', 'Archived organizations', 'Banners', 'Activity']);
  assert.equal(document.querySelector('nav a[href="/institutes"]').getAttribute('aria-current'), 'page');
  assert.equal(document.querySelector('h1').textContent, 'Organizations');
  assert.equal(document.querySelector('input[type="search"]').getAttribute('aria-label'), 'Search organizations');
  assert.equal(document.querySelector('.subtitle').textContent, '2 organizations');
  assert.match(document.querySelector('tbody').textContent, /Empty Campus/);
  assert.deepEqual([...document.querySelectorAll('.metric')].map(node => node.textContent), ['2', '3Rooms', '0', '0Rooms']);
  const firstLink = document.querySelector('.institutionLink').getAttribute('href');
  assert.ok(firstLink.endsWith('/a'));
  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Empty');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.match(document.querySelector('tbody').textContent, /Empty Campus/);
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
  assert.equal(document.querySelector('.institutionLink'), null);
});
test('a late overview response cannot repopulate a demoted account', async () => {
  let release;
  state.gate = new Promise(resolve => { release = resolve; });
  await render();
  await render('admin');
  await act(async () => release());
  assert.equal(document.querySelector('.institutionLink'), null);
  assert.equal(document.querySelector('nav a[href="/institutes"]'), null);
});


test('a missing count endpoint still lists permitted institute names without invented zero counts', async () => {
  state.failure = { code: 'PGRST202' };
  await render();
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  assert.match(document.querySelector('tbody').textContent, /First Campus/);
  assert.equal(document.querySelector('.metric').textContent, '—');
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test('organization rows keep counts without displaying area names', async () => {
  state.metadata = [{ id: 'area-a', sensor_id: 'sensor-a', institute_id: 'a', name: 'Library', area_name: 'Library' },
    { id: 'area-b', sensor_id: 'sensor-b', institute_id: 'b', name: 'Canyon', area_name: 'Canyon' }];
  await render();
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  const cards = [...document.querySelectorAll('tbody tr')];
  assert.equal(cards.length, 2);
  assert.ok(cards.every(card => !/Library|Canyon/.test(card.textContent)));
  assert.equal(document.querySelector('.areaNames'), null);
  assert.doesNotMatch(document.querySelector('thead').textContent, /Area names/);
  assert.equal(cards[0].querySelectorAll('.metric').length, 2);
  assert.equal(document.querySelector('.product'), null);
  assert.ok(!document.body.textContent.includes('Open institute'));
  assert.equal(document.querySelector('.refresh'), null);
});


test('Team navigation opens the system admin list and retains the originating dashboard', async () => {
  await render('checkit_admin', '/institutes', '/dashboard/ucsd/library?range=7d');
  await act(async () => document.querySelector('a[href="/institutes/team"]').click());
  await until(() => document.querySelector('tbody')?.textContent.includes('Alice Admin'));
  assert.equal(document.querySelector('h1').textContent, 'Team');
  assert.equal(document.querySelector('a[href="/institutes/team"]').getAttribute('aria-current'), 'page');
  assert.ok([...document.querySelectorAll('a')].find(link => link.textContent.includes('Back to app'))?.getAttribute('href') === '/dashboard/ucsd/library?range=7d');
  const input = document.querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'ben@example.test');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.match(document.querySelector('tbody').textContent, /Ben Admin/);
  assert.equal(document.querySelector('tbody').textContent.includes('Alice Admin'), false);
});

test('a late Team response cannot repopulate a demoted viewer', async () => {
  let release;
  team.gate = new Promise(resolve => { release = resolve; });
  await render('checkit_admin', '/institutes/team');
  await render('admin', '/institutes/team');
  await act(async () => release());
  assert.equal(document.querySelector('#system-team-title'), null);
  assert.equal(document.querySelector('tbody'), null);
});

test('system Team errors are visible and do not show a partial member directory', async () => {
  team.failure = new Error('Denied');
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelector('[role="alert"]'));
  assert.equal(document.querySelector('tbody'), null);
  assert.match(document.querySelector('[role="alert"]').textContent, /could not load/);
});

async function fill(field, value) {
  const input = document.getElementById(field);
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}
async function submitOrganization() {
  await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
}

test('New organization opens the form, suggests a slug, and shows the new row after confirmed creation', async () => {
  await render();
  await act(async () => document.querySelector('a[href="/institutes/new"]').click());
  assert.equal(document.querySelector('h1').textContent, 'New organization');
  await fill('organization-name', 'Acme University');
  assert.equal(document.getElementById('organization-slug').value, 'acme-university');
  await submitOrganization();
  await until(() => document.querySelector('tbody')?.textContent.includes('Acme University'));
  assert.deepEqual(creation.calls, [{ organization_name: 'Acme University', organization_slug: 'acme-university' }]);
  assert.match(document.querySelector('[role="status"]').textContent, /Acme University created/);
});

test('manual slugs survive name changes and duplicate errors retain both fields', async () => {
  creation.error = { code: '23505' };
  await render('checkit_admin', '/institutes/new');
  await fill('organization-name', 'Acme University');
  await fill('organization-slug', 'acme-west');
  await fill('organization-name', 'Acme West Campus');
  await submitOrganization();
  assert.equal(document.getElementById('organization-slug').value, 'acme-west');
  assert.equal(document.getElementById('organization-name').value, 'Acme West Campus');
  assert.match(document.querySelector('[role="alert"]').textContent, /already in use/);
  assert.equal(document.querySelector('button[type="submit"]').disabled, false);
});

test('pending creation blocks duplicate submissions and disables cancellation', async () => {
  let release;
  creation.gate = new Promise(resolve => { release = resolve; });
  await render('checkit_admin', '/institutes/new');
  await fill('organization-name', 'Acme University');
  await submitOrganization();
  await submitOrganization();
  assert.equal(creation.calls.length, 1);
  assert.equal(document.querySelector('button[type="submit"]').disabled, true);
  assert.equal([...document.querySelectorAll('button')].find(button => button.textContent === 'Cancel').disabled, true);
  await act(async () => release());
  await until(() => document.querySelector('h1')?.textContent === 'Organizations');
});

test('missing creation setup fails closed and preserves the organization draft', async () => {
  creation.error = { code: 'PGRST202' };
  await render('checkit_admin', '/institutes/new');
  await fill('organization-name', 'Acme University');
  await submitOrganization();
  assert.match(document.querySelector('[role="alert"]').textContent, /not set up/);
  assert.equal(document.getElementById('organization-name').value, 'Acme University');
  assert.equal(rows.length, 2);
});

test('canceling creation returns to Organizations without a mutation', async () => {
  await render('checkit_admin', '/institutes/new');
  await fill('organization-name', 'Abandoned');
  await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Cancel').click());
  await until(() => document.querySelector('h1')?.textContent === 'Organizations');
  assert.equal(creation.calls.length, 0);
});

async function openRemoval(name = 'Empty Campus') {
  await render();
  await until(() => document.querySelector(`[aria-label="Remove ${name}"]`));
  await act(async () => document.querySelector(`[aria-label="Remove ${name}"]`).click());
  await until(() => !document.querySelector('dialog [role="status"]')?.textContent.includes('Checking'));
}
const removalSubmit = () => document.querySelector('dialog button[type="submit"]');
async function confirmRemoval() {
  await act(async () => document.querySelector('dialog form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
}

test('Remove requires the exact name and only hides the row after server confirmation', async () => {
  await openRemoval();
  assert.ok(document.querySelector('dialog').open);
  assert.equal(removalSubmit().disabled, true);
  await fill('organization-remove-name', 'empty campus');
  assert.equal(removalSubmit().disabled, true);
  await fill('organization-remove-name', 'Empty Campus');
  assert.equal(removalSubmit().disabled, false);
  await confirmRemoval();
  await until(() => document.querySelector('dialog') === null);
  assert.equal(document.querySelector('[aria-label="Remove Empty Campus"]'), null);
  assert.ok(document.querySelector('[aria-label="Remove First Campus"]'));
  assert.deepEqual(removal.calls, [{ target_institute: 'b', confirmation_name: 'Empty Campus', expected_version: 'version-b' }]);
  assert.match(document.querySelector('[role="status"]').textContent, /Empty Campus removed/);
});

test('populated organizations show blockers and never enable confirmation', async () => {
  await openRemoval('First Campus');
  assert.match(document.querySelector('dialog').textContent, /locations/);
  assert.equal(document.querySelector('#organization-remove-name'), null);
  assert.equal(removalSubmit().disabled, true);
  await confirmRemoval();
  assert.equal(removal.calls.length, 0);
});

test('Cancel and Escape dismiss a draft without removing an organization', async () => {
  await openRemoval();
  await fill('organization-remove-name', 'Empty Campus');
  await act(async () => [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').click());
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(removal.calls.length, 0);
  await act(async () => document.querySelector('[aria-label="Remove Empty Campus"]').click());
  await until(() => document.querySelector('#organization-remove-name'));
  await act(async () => document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(removal.calls.length, 0);
});

test('pending removal rejects a double submit and blocks Escape and Cancel', async () => {
  let release;
  removal.gate = new Promise(resolve => { release = resolve; });
  await openRemoval();
  await fill('organization-remove-name', 'Empty Campus');
  await confirmRemoval();
  await confirmRemoval();
  assert.equal(removal.calls.length, 1);
  assert.equal([...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').disabled, true);
  await act(async () => document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
  assert.ok(document.querySelector('dialog'));
  assert.ok(document.querySelector('[aria-label="Remove Empty Campus"]'));
  await act(async () => release());
  await until(() => document.querySelector('dialog') === null);
});

test('stale confirmation requires a fresh check and new name confirmation', async () => {
  removal.error = { code: '40001' };
  await openRemoval();
  await fill('organization-remove-name', 'Empty Campus');
  await confirmRemoval();
  assert.equal(removalSubmit().disabled, true);
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /changed/);
  await act(async () => [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Check again').click());
  await until(() => document.querySelector('#organization-remove-name'));
  assert.equal(document.querySelector('#organization-remove-name').value, '');
  assert.equal(removalSubmit().disabled, true);
});

test('failed removal preserves the row and typed confirmation', async () => {
  removal.error = { code: '23503' };
  await openRemoval();
  await fill('organization-remove-name', 'Empty Campus');
  await confirmRemoval();
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /linked data/);
  assert.ok(document.querySelector('[aria-label="Remove Empty Campus"]'));
  assert.equal(document.querySelector('#organization-remove-name').value, 'Empty Campus');
});

test('missing removal setup cannot expose an enabled destructive button', async () => {
  removal.reviewError = { code: 'PGRST202' };
  await openRemoval();
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /not set up/);
  assert.equal(removalSubmit().disabled, true);
  assert.equal(removal.calls.length, 0);
});

test('demotion while review is pending removes the dialog and cannot restore it later', async () => {
  let release;
  removal.reviewGate = new Promise(resolve => { release = resolve; });
  await render();
  await until(() => document.querySelector('[aria-label="Remove Empty Campus"]'));
  await act(async () => document.querySelector('[aria-label="Remove Empty Campus"]').click());
  await render('admin');
  await act(async () => release());
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(removal.calls.length, 0);
});

async function openMemberRemoval() {
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelector('[aria-label="Remove Ben Admin"]'));
  const trigger = document.querySelector('[aria-label="Remove Ben Admin"]');
  assert.equal(trigger.textContent.trim(), '', 'row removal is an accessible icon button');
  assert.equal(trigger.title, 'Remove Ben Admin');
  await act(async () => trigger.click());
  await until(() => document.querySelector('#system-admin-remove-name') || document.querySelector('dialog [role="alert"]'));
}
async function submitMemberRemoval() {
  await act(async () => document.querySelector('dialog form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
}

test('the Team X button requires exact-name confirmation and only removes the confirmed row', async () => {
  await openMemberRemoval();
  assert.equal(document.querySelector('dialog button[type="submit"]').disabled, true);
  await fill('system-admin-remove-name', 'ben admin');
  await submitMemberRemoval();
  assert.equal(team.removals.length, 0);
  await fill('system-admin-remove-name', 'Ben Admin');
  assert.equal(document.querySelector('dialog button[type="submit"]').disabled, false);
  await submitMemberRemoval();
  await until(() => document.querySelector('dialog') === null);
  assert.equal(document.querySelector('[aria-label="Remove Ben Admin"]'), null);
  assert.ok(document.querySelector('[aria-label="Remove Alice Admin"]'));
  assert.deepEqual(team.removals, [{ id: 'system-b', confirmation: 'Ben Admin' }]);
  assert.match(document.querySelector('[role="status"]').textContent, /Ben Admin removed/);
  assert.equal(document.querySelector('.subtitle').textContent, '1 system admin');
});

test('your own Team row has a disabled X button and cannot start removal', async () => {
  team.members.push({ id: 'current', full_name: 'Current Admin', email: 'current@example.test', role: 'checkit_admin' });
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelector('[aria-label="Remove Current Admin"]'));
  const trigger = document.querySelector('[aria-label="Remove Current Admin"]');
  assert.equal(trigger.disabled, true);
  assert.match(trigger.title, /cannot remove yourself/);
  await act(async () => trigger.click());
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(team.removals.length, 0);
});

test('canceling member confirmation leaves the member and account untouched', async () => {
  await openMemberRemoval();
  await fill('system-admin-remove-name', 'Ben Admin');
  await act(async () => [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').click());
  assert.equal(document.querySelector('dialog'), null);
  assert.ok(document.querySelector('[aria-label="Remove Ben Admin"]'));
  assert.equal(team.removals.length, 0);
});

test('pending member removal blocks double submissions and dismissal', async () => {
  let release;
  team.removalGate = new Promise(resolve => { release = resolve; });
  await openMemberRemoval();
  await fill('system-admin-remove-name', 'Ben Admin');
  await submitMemberRemoval();
  await submitMemberRemoval();
  assert.equal(team.removals.length, 1);
  assert.equal([...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').disabled, true);
  await act(async () => document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
  assert.ok(document.querySelector('dialog'));
  assert.ok(document.querySelector('[aria-label="Remove Ben Admin"]'));
  await act(async () => release());
  await until(() => document.querySelector('dialog') === null);
});

test('failed member removal retains the typed name and directory row', async () => {
  team.removalError = new Error('Could not remove user. Try again.');
  await openMemberRemoval();
  await fill('system-admin-remove-name', 'Ben Admin');
  await submitMemberRemoval();
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /Could not remove user/);
  assert.equal(document.querySelector('#system-admin-remove-name').value, 'Ben Admin');
  assert.ok(document.querySelector('[aria-label="Remove Ben Admin"]'));
});

test('failed member identity review keeps Remove disabled', async () => {
  team.reviewError = new Error('This system admin is no longer available.');
  await openMemberRemoval();
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /no longer available/);
  assert.equal(document.querySelector('dialog button[type="submit"]').disabled, true);
  assert.equal(team.removals.length, 0);
});

async function chooseStatus(status) {
  await act(async () => document.querySelector(`nav a[href="${status === 'archived' ? '/institutes/archived' : '/institutes'}"]`).click());
  await until(() => document.querySelector('h1')?.textContent === (status === 'archived' ? 'Archived organizations' : 'Organizations'));
  assert.equal(document.querySelector('[aria-label="Institution status"]'), null);
}
async function openLifecycle() {
  lifecycle.enabled = true;
  await render(); await until(() => document.querySelectorAll('tbody tr').length === 2);
  await act(async () => [...document.querySelectorAll('tbody button')].find(button => button.getAttribute('aria-label') === 'Archive First Campus').click());
  await until(() => document.querySelector('#organization-lifecycle-name'));
}
test('archive confirmation retains populated organizations and restore uses their current server state', async () => {
  await openLifecycle();
  await fill('organization-lifecycle-name', 'first campus');
  await submitMemberRemoval(); assert.equal(lifecycle.calls.length, 0);
  await fill('organization-lifecycle-name', 'First Campus');
  await submitMemberRemoval(); await until(() => !document.querySelector('dialog'));
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.equal(rows.find(row => row.institute_id === 'a').area_count, 2);
  await chooseStatus('archived');
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.equal(document.querySelector('.institutionLink').getAttribute('aria-disabled'), 'true');
  await act(async () => [...document.querySelectorAll('tbody button')].find(button => button.getAttribute('aria-label') === 'Restore First Campus').click());
  await until(() => document.querySelector('#organization-lifecycle-name'));
  await fill('organization-lifecycle-name', 'First Campus'); await submitMemberRemoval();
  await until(() => !document.querySelector('dialog'));
  await chooseStatus('active');
  assert.equal(document.querySelectorAll('tbody tr').length, 2);
  assert.deepEqual(lifecycle.calls.map(call => call.archive), [true, false]);
});
test('archive submission blocks duplicate actions and dismissal; stale reviews require checking again', async () => {
  let release; lifecycle.gate = new Promise(resolve => { release = resolve; });
  await openLifecycle(); await fill('organization-lifecycle-name', 'First Campus');
  const form = document.querySelector('dialog form');
  try {
    await act(async () => { form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
    assert.ok(document.querySelector('dialog')); assert.equal(lifecycle.calls.length, 1);
    lifecycle.error = { code: '40001' }; await act(async () => release());
    await until(() => document.querySelector('[role="alert"]'));
    assert.equal(document.querySelector('dialog button[type="submit"]').disabled, true);
    await act(async () => [...document.querySelectorAll('dialog button')].find(button => button.textContent === 'Check again').click());
    await until(() => document.querySelector('#organization-lifecycle-name'));
    assert.equal(document.querySelector('#organization-lifecycle-name').value, '');
  } finally { release(); }
});
test('system admin invitations send one multi-email batch and keep the dialog locked during delivery', async () => {
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Invite').click());
  await until(() => document.querySelector('textarea'));
  const textarea = document.querySelector('textarea');
  await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'new@example.test; second@example.test new@example.test'); textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
  let release; invitations.gate = new Promise(resolve => { release = resolve; });
  try {
    await submitMemberRemoval();
    await act(async () => document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
    assert.ok(document.querySelector('dialog'));
    await act(async () => release());
    await until(() => document.querySelectorAll('.inviteResults li').length === 2);
    assert.deepEqual(invitations.calls.map(call => call.email), ['new@example.test', 'second@example.test']);
    assert.ok(invitations.calls.every(call => call.assigned_institute === 'a'));
    assert.equal(document.querySelector('textarea').value, '');
  } finally { release(); }
});

test('pending system admin invitations show status and retain the team if resend fails', async () => {
  team.members[1].access_status = 'pending_invite'; team.members[1].invitation_expires_at = '2027-01-01T00:00:00Z';
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelector('[aria-label="Resend invite to ben@example.test"]'));
  assert.match(document.querySelector('tbody').textContent, /Invited/);
  invitations.error = new Error('Invitation limit reached.');
  await act(async () => document.querySelector('[aria-label="Resend invite to ben@example.test"]').click());
  await until(() => document.querySelector('[role="alert"]'));
  assert.match(document.querySelector('[role="alert"]').textContent, /limit reached/);
  assert.equal(document.querySelectorAll('tbody tr').length, 2);
  assert.ok(document.querySelector('[aria-label="Remove Ben Admin"]'));
  assert.deepEqual(invitations.calls, [{ email: 'ben@example.test', resendId: 'system-b' }]);
});

test('an organization archived by another admin before review cannot silently change the requested action', async () => {
  lifecycle.enabled = true;
  await render(); await until(() => document.querySelectorAll('tbody tr').length === 2);
  rows[0].archived_at = '2026-12-21T12:00:00Z';
  await act(async () => [...document.querySelectorAll('tbody button')].find(button => button.getAttribute('aria-label') === 'Archive First Campus').click());
  await until(() => document.querySelector('dialog [role="alert"]'));
  assert.match(document.querySelector('dialog [role="alert"]').textContent, /status changed/);
  assert.equal(document.querySelector('dialog button[type="submit"]').disabled, true);
  assert.equal(document.querySelector('#organization-lifecycle-name'), null);
  assert.equal(lifecycle.calls.length, 0);
});

test('System Admin suspension requires the exact name and self suspension stays disabled', async () => {
  team.members.push({id:'current',full_name:'Current Admin',email:'current@example.test',role:'checkit_admin'});
  await render('checkit_admin','/institutes/team');
  await until(()=>document.querySelector('[aria-label="Suspend Ben Admin"]'));
  assert.equal(document.querySelector('[aria-label="Suspend Current Admin"]').disabled,true);
  await act(async()=>document.querySelector('[aria-label="Suspend Ben Admin"]').click());
  await until(()=>document.querySelector('#member-status-name'));
  await fill('member-status-name','ben admin');await submitMemberRemoval();assert.equal(ops.statusCalls.length,0);
  await fill('member-status-name','Ben Admin');await submitMemberRemoval();
  await until(()=>!document.querySelector('dialog'));
  assert.ok(document.querySelector('[aria-label="Reactivate Ben Admin"]'));assert.equal(ops.statusCalls[0].suspend,true);
  await act(async()=>document.querySelector('[aria-label="Reactivate Ben Admin"]').click());
  await until(()=>document.querySelector('#member-status-name'));await fill('member-status-name','Ben Admin');await submitMemberRemoval();
  await until(()=>!document.querySelector('dialog'));
  assert.ok(document.querySelector('[aria-label="Suspend Ben Admin"]'));assert.equal(ops.statusCalls[1].suspend,false);
});
test('organization details keep counts, admins and editable contacts together', async () => {
  await render();await until(()=>document.querySelector('[aria-label="Details for First Campus"]'));
  await act(async()=>document.querySelector('[aria-label="Details for First Campus"]').click());
  await until(()=>document.querySelector('.detailMetrics'));
  assert.equal(document.querySelector('[aria-label="Onboarding status"]'),null);
  assert.match(document.querySelector('dialog').textContent,/Organization admins/);assert.match(document.querySelector('dialog').textContent,/Ordinary Member/);
  assert.match(document.querySelector('.detailMetrics').textContent,/Devices2/);
  await act(async()=>[...document.querySelectorAll('dialog button')].find(button=>button.textContent.includes('Add contact')).click());
  for (const [label,value] of [['name','Customer Contact'],['email','contact@example.test']]) {
    const input=document.querySelector(`[aria-label="Contact 1 ${label}"]`);await act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
  }
  await submitMemberRemoval();await until(()=>ops.saves.length===1 && document.querySelector('[role="status"]'));
  assert.equal(ops.saves[0].expected_version,'0');assert.equal(ops.saves[0].contacts[0].email,'contact@example.test');assert.equal(ops.saves[0].onboarding_status,'not_started');
});
test('activity shows recorded actor identity and source without rendering untrusted HTML', async () => {
  ops.activities=[{key:'auth:test',occurred_at:'2026-12-21T12:00:00Z',actor_name:'<img src=x>',actor_email:'actor@example.test',action:'auth_login',subject_name:'Alice',source:'supabase_auth'}];
  await render('checkit_admin','/institutes/activity');
  await until(()=>document.querySelectorAll('tbody tr').length===1);
  assert.match(document.querySelector('tbody').textContent,/Sign-in event/);assert.match(document.querySelector('tbody').textContent,/Supabase Auth/);
  assert.equal(document.querySelector('tbody img'),null);assert.match(document.querySelector('tbody').textContent,/<img src=x>/);
});

async function openOrganizationInvite() {
  await render();await until(()=>document.querySelector('[aria-label="Details for First Campus"]'));
  await act(async()=>document.querySelector('[aria-label="Details for First Campus"]').click());
  await until(()=>document.querySelector('[aria-label="Invite members to First Campus"]'));
  await act(async()=>document.querySelector('[aria-label="Invite members to First Campus"]').click());
  await until(()=>document.querySelector('[aria-labelledby="invite-organization-members-title"] [aria-label="Member role"]'));
}
async function prepareOrganizationInvite(emails) {
  const dialog=document.querySelector('[aria-labelledby="invite-organization-members-title"]');
  await act(async()=>{
    const textarea=dialog.querySelector('textarea');Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,'value').set.call(textarea,emails);textarea.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    const select=dialog.querySelector('[aria-label="Member role"]');select.value='custom:viewer';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  });return dialog;
}
test('organization details invite regular members into the fixed organization with partial results',async()=>{
  orgInvites.failures['failed@example.test']='Email delivery failed.';
  await openOrganizationInvite();
  const dialog=await prepareOrganizationInvite('new@example.test failed@example.test NEW@example.test');
  assert.equal(dialog.querySelector('[aria-label="Home organization"]'),null);
  assert.ok(![...dialog.querySelectorAll('[aria-label="Member role"] option')].some(option=>option.value==='checkit_admin'));
  await act(async()=>dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  await until(()=>dialog.querySelectorAll('.inviteResults li').length===2);
  assert.deepEqual(orgInvites.calls.map(call=>[call.id,call.email]),[['a','new@example.test'],['a','failed@example.test']]);
  assert.equal(dialog.querySelector('textarea').value,'failed@example.test');
  assert.match(dialog.querySelector('.inviteResults').textContent,/Email delivery failed/);
  await act(async()=>dialog.querySelector('[aria-label="Close invitation"]').click());
  assert.ok(document.querySelector('[aria-labelledby="organization-details-title"]'));
});
test('organization invitation locks both dialogs during delivery and retains detail drafts',async()=>{
  await openOrganizationInvite();
  const parent=document.querySelector('[aria-labelledby="organization-details-title"]');
  await act(async()=>[...parent.querySelectorAll('button')].find(button=>button.textContent.includes('Add contact')).click());
  const contact=parent.querySelector('[aria-label="Contact 1 name"]');
  await act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(contact,'Unsaved contact');contact.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
  let release;orgInvites.gate=new Promise(resolve=>{release=resolve;});
  const dialog=await prepareOrganizationInvite('new@example.test');
  try {
    await act(async()=>{for(let i=0;i<2;i++)dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));});
    await act(async()=>{dialog.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));parent.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));});
    assert.equal(document.querySelectorAll('dialog').length,2);assert.equal(orgInvites.calls.length,1);
    await act(async()=>release());await until(()=>dialog.querySelectorAll('.inviteResults li').length===1);
    await act(async()=>dialog.querySelector('[aria-label="Close invitation"]').click());
    assert.equal(parent.querySelector('[aria-label="Contact 1 name"]').value,'Unsaved contact');
  }finally{release();}
});
test('archived organization details disable member invitations',async()=>{
  ops.details={institute_id:'a',full_name:'First Campus',version:'0',contacts:[],members:[],onboarding_status:'not_started',archived_at:'2026-12-21T12:00:00Z'};
  await render();await until(()=>document.querySelector('[aria-label="Details for First Campus"]'));
  await act(async()=>document.querySelector('[aria-label="Details for First Campus"]').click());
  await until(()=>document.querySelector('[aria-label="Invite members to First Campus"]'));
  assert.equal(document.querySelector('[aria-label="Invite members to First Campus"]').disabled,true);assert.equal(orgInvites.calls.length,0);
});

test('switching browser tabs retains organizations; leaving and returning loads the directory again', async () => {
  await render();
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  const loadedCalls = state.calls;
  const input = document.querySelector('[aria-label="Search organizations"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'First');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    window.dispatchEvent(new dom.window.Event('blur'));
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    window.dispatchEvent(new dom.window.Event('focus'));
    window.dispatchEvent(new dom.window.Event('focus'));
  });
  assert.equal(state.calls, loadedCalls);
  assert.equal(document.querySelector('[aria-label="Search organizations"]').value, 'First');
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.equal(document.querySelector('[aria-label="Organizations"]').getAttribute('aria-busy'), 'false');
  await act(async () => document.querySelector('nav a[href="/institutes/team"]').click());
  await until(() => document.querySelector('h1')?.textContent === 'Team');
  await act(async () => document.querySelector('nav a[href="/institutes"]').click());
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  assert.equal(state.calls, loadedCalls + 1);
});

const pendingAdmin={id:'invited-admin',full_name:'Invited Admin',email:'invited@example.test',role:'admin',assigned_institute:'a',status:'expired',invitation_sent_at:'2026-12-21T00:00:00Z',invitation_expires_at:'2026-12-21T00:15:00Z'};
const pendingMember={...pendingAdmin,id:'invited-member',full_name:'Invited Member',email:'member@example.test',role:'field_operator',status:'pending'};
async function openPendingInvitations(){
 orgInvites.pending=[{...pendingAdmin},{...pendingMember}];
 ops.details={institute_id:'a',full_name:'First Campus',contacts:[],members:[{id:'ordinary',full_name:'Existing Admin',role:'admin',email:'existing@example.test'},pendingAdmin,{...pendingMember,role_name:'Reviewer'}],version:'0',onboarding_status:'not_started'};
 await render();await until(()=>document.querySelector('[aria-label="Details for First Campus"]'));
 await act(async()=>document.querySelector('[aria-label="Details for First Campus"]').click());
 await until(()=>document.querySelector('[aria-label="Resend invite to invited@example.test"]'));
}
test('pending invitations stay beside names in the admin and member directories',async()=>{
 await openPendingInvitations();
 const invite=document.querySelector('[aria-label="Invite members to First Campus"]');
 const admins=document.querySelector('[aria-label="Organization admins"]');const members=document.querySelector('[aria-label="Members"]');
 assert.ok(invite.compareDocumentPosition(admins)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
 assert.ok(invite.compareDocumentPosition(members)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
 assert.equal(document.querySelector('[aria-label="Pending invitations"]'),null);
 assert.match(admins.textContent,/Existing Admin/);
 const adminRow=admins.querySelector('[aria-label="Resend invite to invited@example.test"]').closest('li');
 assert.match(adminRow.querySelector('.memberName').textContent,/Invited Admin.*Pending invitation/);
 assert.equal(adminRow.querySelectorAll('time').length,0);
 assert.doesNotMatch(adminRow.textContent,/Sent|Expires|expired/i);
 const memberRow=members.querySelector('[aria-label="Resend invite to member@example.test"]').closest('li');
 assert.match(memberRow.querySelector('.memberName').textContent,/Invited Member.*Pending invitation/);
 assert.match(memberRow.textContent,/Reviewer/);
 assert.equal(admins.querySelectorAll('li').length,2);
 assert.equal(members.querySelectorAll('li').length,1);
 await act(async()=>document.querySelector('[aria-label="Resend invite to invited@example.test"]').click());
 assert.deepEqual(orgInvites.resends,[{id:'a',memberId:'invited-admin'}]);
});
test('Revoke requires email confirmation and preserves existing admins and members',async()=>{
 await openPendingInvitations();
 await act(async()=>document.querySelector('[aria-label="Revoke invite to invited@example.test"]').click());
 await until(()=>document.querySelector('#invitation-revoke-email'));
 const dialog=document.querySelector('[aria-labelledby="invitation-revoke-title"]');
 await fill('invitation-revoke-email','wrong@example.test');
 await act(async()=>dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 assert.equal(orgInvites.revocations.length,0);
 await fill('invitation-revoke-email','invited@example.test');
 await act(async()=>dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 await until(()=>!document.querySelector('[aria-labelledby="invitation-revoke-title"]'));
 assert.deepEqual(orgInvites.revocations,[{id:'a',memberId:'invited-admin',email:'invited@example.test'}]);
 assert.match(document.querySelector('[aria-label="Organization admins"]').textContent,/Existing Admin/);
 assert.match(document.querySelector('[aria-label="Organization admins"] .invitationBadge').textContent,/Invite revoked/);
 assert.equal(document.querySelector('[aria-label="Revoke invite to invited@example.test"]').disabled,true);
});
test('a signup completed during revoke confirmation disables retry and leaves the account intact',async()=>{
 await openPendingInvitations();await act(async()=>document.querySelector('[aria-label="Revoke invite to invited@example.test"]').click());
 await until(()=>document.querySelector('#invitation-revoke-email'));await fill('invitation-revoke-email','invited@example.test');
 orgInvites.revokeError=Object.assign(new Error('Signup is complete. Reload invitation.'),{code:'INVITATION_CHANGED'});
 const dialog=document.querySelector('[aria-labelledby="invitation-revoke-title"]');
 await act(async()=>dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 await until(()=>dialog.querySelector('[role="alert"]'));assert.equal(dialog.querySelector('button[type="submit"]').disabled,true);
 assert.equal(orgInvites.pending[0].status,'expired');assert.ok(document.querySelector('[aria-label="Organization admins"]'));
});


test('returning to system Team preserves its search and open invitation draft', async () => {
  await render('checkit_admin', '/institutes/team');
  await until(() => document.querySelectorAll('tbody tr').length === 2);
  const loadedCalls = team.calls;
  const search = document.querySelector('[aria-label="Search system admins"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(search, 'Ben');
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    document.querySelector('button.createButton').click();
  });
  await until(() => document.querySelector('[aria-label="Home organization"]'));
  const invite = document.querySelector('[aria-label="Home organization"]');
  await act(async () => {
    window.dispatchEvent(new dom.window.Event('blur'));
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    window.dispatchEvent(new dom.window.Event('focus'));
  });
  assert.equal(team.calls, loadedCalls);
  assert.equal(search.value, 'Ben');
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.equal(document.querySelector('[aria-label="Home organization"]'), invite);
  assert.equal(document.querySelector('[aria-label="System admin team"]').getAttribute('aria-busy'), 'false');
});

async function openCommercialPanel() {
 await render(); await until(()=>document.querySelector('[aria-label="Details for First Campus"]'));
 await act(async()=>document.querySelector('[aria-label="Details for First Campus"]').click());
 await until(()=>document.querySelector('[aria-label="Billing"]'));
}
async function editCommercial(label, value) {
 const field=[...document.querySelectorAll('dialog label')].find(node=>node.firstChild.textContent===label).querySelector('input,select,textarea');
 await act(async()=>{
  const prototype=field.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:field.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,value);
  field.dispatchEvent(new dom.window.Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
 }); return field;
}
test('billing and contract fields save with contacts and retain a failed draft', async()=>{
 await openCommercialPanel();
 assert.equal(document.querySelector('[aria-label="Billing"] select').value,'');
 await editCommercial('Amount per billing cycle','1200.50'); await editCommercial('Currency code','USD');
 await editCommercial('Billing status','Current'); await editCommercial('Contract status','Signed');
 const notes=await editCommercial('Renewal and notice terms','30 days notice');
 ops.error={code:'40001'};
 await submitMemberRemoval(); await until(()=>document.querySelector('[role="alert"]'));
 assert.equal(notes.value,'30 days notice'); assert.equal(ops.saves.length,1);
 assert.equal(ops.saves[0].commercial.amount,'1200.50'); assert.equal(ops.saves[0].commercial.contract_status,'Signed');
 assert.equal([...document.querySelectorAll('button')].find(button=>button.textContent==='Save details').disabled,true);
});
test('billing setup missing preserves the panel and blocks writes',async()=>{
 ops.details={institute_id:'a',full_name:'First Campus',contacts:[],members:[],onboarding_status:'not_started',version:'0'};
 await openCommercialPanel();
 assert.match(document.querySelector('[role="alert"]').textContent,/setup is not finished/);
 assert.equal(document.querySelector('[aria-label="Billing"] select').disabled,true);
 assert.equal([...document.querySelectorAll('button')].find(button=>button.textContent==='Save details').disabled,true);
});

function pagedMemberFixture() {
 const members = [
  ...Array.from({length:7}, (_,index)=>({id:`admin-${index}`,full_name:`Admin ${index+1}`,email:`admin${index+1}@example.test`,role:'admin'})),
  ...Array.from({length:13}, (_,index)=>({id:`member-${index}`,full_name:`Person ${index+1}`,email:`person${index+1}@example.test`,role:'field_operator',role_name:index%2===0?'Analyst':'Viewer'})),
 ];
 ops.details={institute_id:'a',full_name:'First Campus',contacts:[],members,commercial:{},onboarding_status:'not_started',version:'0'};
 return members;
}
async function searchOrganizationMembers(value) {
 const input=document.querySelector('[aria-label="Search organization members"]');
 await act(async()=>{
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 });
}
const memberNames = title => [...document.querySelectorAll(`[aria-label="${title}"] li strong`)].map(node=>node.textContent);
test('each organization member section pages five people at a time with independent boundaries',async()=>{
 pagedMemberFixture(); await openCommercialPanel();
 assert.deepEqual(memberNames('Members'),['Person 1','Person 2','Person 3','Person 4','Person 5']);
 assert.deepEqual(memberNames('Organization admins'),['Admin 1','Admin 2','Admin 3','Admin 4','Admin 5']);
 assert.equal(document.querySelector('[aria-label="Members: previous page"]').disabled,true);
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 assert.deepEqual(memberNames('Members'),['Person 6','Person 7','Person 8','Person 9','Person 10']);
 assert.deepEqual(memberNames('Organization admins'),['Admin 1','Admin 2','Admin 3','Admin 4','Admin 5']);
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 assert.deepEqual(memberNames('Members'),['Person 11','Person 12','Person 13']);
 assert.equal(document.querySelector('[aria-label="Members: next page"]').disabled,true);
 assert.match(document.querySelector('[aria-label="Members"]').textContent,/11–13 of 13/);
 await act(async()=>document.querySelector('[aria-label="Organization admins: next page"]').click());
 assert.deepEqual(memberNames('Organization admins'),['Admin 6','Admin 7']);
 await act(async()=>document.querySelector('[aria-label="Members: previous page"]').click());
 assert.deepEqual(memberNames('Members'),['Person 6','Person 7','Person 8','Person 9','Person 10']);
});
test('member search covers all pages, names, emails, roles and pending invitations',async()=>{
 pagedMemberFixture();
 orgInvites.pending=[{id:'pending-search',full_name:'Taylor Pending',email:'pending-search@example.test',role:'field_operator',role_name:'Viewer',status:'pending'}];
 await openCommercialPanel();
 await editCommercial('Payment terms','Net 30');
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 await searchOrganizationMembers(' PERSON13@EXAMPLE.TEST ');
 assert.deepEqual(memberNames('Members'),['Person 13']);
 assert.equal(document.querySelector('[aria-label="Members pages"]'),null);
 await searchOrganizationMembers('analyst');
 assert.deepEqual(memberNames('Members'),['Person 1','Person 3','Person 5','Person 7','Person 9']);
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 assert.deepEqual(memberNames('Members'),['Person 11','Person 13']);
 await searchOrganizationMembers('Taylor');
 assert.deepEqual(memberNames('Members'),['Taylor Pending']);
 assert.ok(document.querySelector('[aria-label="Resend invite to pending-search@example.test"]'));
 await searchOrganizationMembers('no such person');
 assert.match(document.querySelector('[aria-label="Members"]').textContent,/No matches/);
 assert.equal(document.querySelector('[aria-label="Members pages"]'),null);
 await searchOrganizationMembers('');
 assert.deepEqual(memberNames('Members'),['Person 1','Person 2','Person 3','Person 4','Person 5']);
 assert.equal([...document.querySelectorAll('dialog label')].find(node=>node.firstChild.textContent==='Payment terms').querySelector('input').value,'Net 30');
});
test('a member refresh clamps the current page when the list gets smaller',async()=>{
 const members=pagedMemberFixture();
 ops.details.members=members.filter(person=>person.role!=='admin').slice(0,10);
 orgInvites.pending=[{id:'last-invite',full_name:'Last Invite',email:'last@example.test',role:'field_operator',status:'pending'}];
 await openCommercialPanel();
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 assert.deepEqual(memberNames('Members'),['Last Invite']);
 ops.details={...ops.details,members:[]};
 await act(async()=>document.querySelector('[aria-label="Resend invite to last@example.test"]').click());
 await until(()=>document.querySelector('[aria-label="Resend invite to last@example.test"]')?.disabled===false);
 assert.deepEqual(memberNames('Members'),['Last Invite']);
 assert.match(document.querySelector('[aria-label="Members"]').textContent,/1–1 of 1/);
 assert.equal(document.querySelector('[aria-label="Members pages"]'),null);
});
test('opening another organization starts its member directory with no search or page state',async()=>{
 pagedMemberFixture(); await openCommercialPanel();
 await searchOrganizationMembers('Person');
 await act(async()=>document.querySelector('[aria-label="Members: next page"]').click());
 await act(async()=>document.querySelector('[aria-label="Close organization details"]').click());
 ops.details={...ops.details,institute_id:'b',full_name:'Empty Campus'};
 await act(async()=>document.querySelector('[aria-label="Details for Empty Campus"]').click());
 await until(()=>document.querySelector('[aria-label="Search organization members"]'));
 assert.equal(document.querySelector('[aria-label="Search organization members"]').value,'');
 assert.deepEqual(memberNames('Members'),['Person 1','Person 2','Person 3','Person 4','Person 5']);
});

test('a fresh System Admin visit hides navigation until its complete page is ready',async()=>{
 let release;state.gate=new Promise(resolve=>{release=resolve});
 try {
  await render();await until(()=>document.querySelector('.shellLoading'));
  const navigation=document.querySelector('[aria-label="System admin"]');
  assert.ok(navigation.closest('[inert]'));
  assert.ok(document.querySelector('.pendingShell [aria-labelledby="institutes-title"]'));
  assert.equal(document.querySelectorAll('.shellLoading [role="status"]').length,1);
  await act(async()=>release());
  await until(()=>!document.querySelector('.pendingShell'));
  assert.equal(document.querySelector('[aria-label="System admin"]'),navigation);
  assert.equal(navigation.closest('[inert]'),null);
  assert.equal(document.querySelectorAll('tbody tr').length,2);
 }finally{release()}
});
test('System Admin navigation remains usable while Team and Activity load together in the workspace',async()=>{
 await render();await until(()=>document.querySelectorAll('tbody tr').length===2&&!document.querySelector('.pendingShell'));
 const navigation=document.querySelector('[aria-label="System admin"]');
 let releaseTeam;team.gate=new Promise(resolve=>{releaseTeam=resolve});
 let releaseActivity;ops.activityGate=new Promise(resolve=>{releaseActivity=resolve});
 try {
  await act(async()=>document.querySelector('nav a[href="/institutes/team"]').click());
  await until(()=>document.querySelector('.contentLoading'));
  assert.equal(document.querySelector('[aria-label="System admin"]'),navigation);
  assert.equal(navigation.closest('[inert]'),null);
  assert.equal(document.querySelector('.shellLoading'),null);
  assert.ok(document.querySelector('.pendingShell [aria-labelledby="system-team-title"]'));
  await act(async()=>document.querySelector('nav a[href="/institutes/activity"]').click());
  await until(()=>document.querySelector('.pendingShell [aria-labelledby="activity-title"]'));
  await act(async()=>releaseTeam());
  assert.ok(document.querySelector('.contentLoading'));
  assert.equal(navigation.closest('[inert]'),null);
  await act(async()=>releaseActivity());
  await until(()=>!document.querySelector('.pendingShell'));
  assert.equal(document.querySelector('[aria-label="System admin"]'),navigation);
  assert.ok(document.querySelector('[aria-labelledby="activity-title"]'));
  assert.equal(document.querySelector('[aria-labelledby="system-team-title"]'),null);
 }finally{releaseTeam();releaseActivity()}
});
test('System Admin request errors release the page and leave navigation available',async()=>{
 let release;team.gate=new Promise(resolve=>{release=resolve});team.failure=new Error('Unavailable');
 try {
  await render('checkit_admin','/institutes/team');await until(()=>document.querySelector('.shellLoading'));
  await act(async()=>release());
  await until(()=>!document.querySelector('.pendingShell'));
  assert.match(document.querySelector('[role="alert"]').textContent,/could not load/);
  assert.equal(document.querySelector('[aria-label="System admin"]').closest('[inert]'),null);
 }finally{release()}
});

test('a delayed System Admin page import keeps navigation visible and uses the workspace loader',async()=>{
 await render();await until(()=>document.querySelectorAll('tbody tr').length===2&&!document.querySelector('.pendingShell'));
 const navigation=document.querySelector('[aria-label="System admin"]');
 let release;ops.activityModuleGate=new Promise(resolve=>{release=resolve});
 let duringLoad;
 const timer=window.setTimeout(()=>{
  duringLoad={navigation:document.querySelector('[aria-label="System admin"]'),inert:navigation.closest('[inert]'),
   fullPage:document.querySelector('.shellLoading'),workspace:document.querySelector('.contentLoading')};
  release();
 },100);
 try {
  await act(async()=>document.querySelector('nav a[href="/institutes/activity"]').click());
  await until(()=>document.querySelector('[aria-labelledby="activity-title"]')&&!document.querySelector('.pendingShell'));
  assert.equal(duringLoad.navigation,navigation);
  assert.equal(duringLoad.inert,null);
  assert.equal(duringLoad.fullPage,null);
  assert.ok(duringLoad.workspace);
  assert.equal(document.querySelector('[aria-label="System admin"]'),navigation);
 }finally{window.clearTimeout(timer);release()}
});
