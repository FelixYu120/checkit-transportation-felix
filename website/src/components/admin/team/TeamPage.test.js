import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { transformWithEsbuild } from "vite";

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: "https://example.test" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
const fixture = globalThis.__checkitTeamTest = {};
const viewerRoleId = '70000000-0000-0000-0000-000000000001';
const operatorRoleId = '70000000-0000-0000-0000-000000000002';
const customViewer = `custom:${viewerRoleId}`;
const customOperator = `custom:${operatorRoleId}`;

const reset = () => Object.assign(fixture, {
  currentUserId: "owner", currentUserRole: "checkit_admin", loads: 0, removeCalls: [], removalGate: null, removeError: null, failRefresh: false,
  inviteVersion: 1, inviteCalls: [], inviteFailures: {}, inviteResult: {ok:true}, inviteError: null, inviteGate: null,
  roleCalls: [], roleError: null, roleGate: null, directoryGate: null,
  groupCatalog: ['Library','Facilities'].map((name,index)=>({id:'group-'+index,institute_id:'institute-a',name,access_mode:'selected',locations:[{kind:'campus',id:'campus-a'}],scope_configured:true,editable:true,version:1})),groupSaveGate:null,groupSaveCalls:[],groupDeleteCalls:[],groupCalls:[],groupError:null,
  customRoles: [
    { id: viewerRoleId, institute_id: 'institute-a', name: 'Viewer', permissions: ['analytics.read'], version: 1 },
    { id: operatorRoleId, institute_id: 'institute-a', name: 'Field Operator', permissions: ['analytics.read','locations.manage'], version: 1 },
  ],
  roleAssignments: [{ id: 'member', custom_role_id: viewerRoleId }], roleDefinitionCalls: [], roleDefinitionError: null, roleDefinitionGate: null, archivedRoles: [],
  grants: [], canGrantAll: true, locationOptions: null, accessCalls: [], accessError: null, accessGate: null, workspaceError: null, actorPermissions: null, teamError: null,
  members: [
    { id: "owner", full_name: "Team Owner", email: "owner@example.test", role: "checkit_admin", assigned_institute: "institute-a" },
    { id: "member", full_name: "Emily Thompson", email: "emily@example.test", role: "viewer", assigned_institute: "institute-a" },
    { id: "protected", full_name: "Another Admin", email: "admin@example.test", role: "admin", assigned_institute: "institute-a" },
  ],
});
reset();
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const source = await readFile(new URL("./TeamPage.jsx", import.meta.url), "utf8");
const transformed = await transformWithEsbuild(source, "TeamPage.jsx", { loader: "jsx", jsx: "transform" });
const reactUrl = import.meta.resolve("react");
const avatarSource = await readFile(new URL("../../Header/ProfileAvatar.jsx", import.meta.url), "utf8");
const avatarTransform = await transformWithEsbuild(avatarSource, "ProfileAvatar.jsx", { loader: "jsx", jsx: "transform" });
const avatarModule = asModule(avatarTransform.code.replace(/from "react"/g, `from ${JSON.stringify(reactUrl)}`));
const groupSource = await readFile(new URL('./TeamGroups.jsx', import.meta.url),'utf8');
const groupTransform = await transformWithEsbuild(groupSource,'TeamGroups.jsx',{loader:'jsx',jsx:'transform'});
const groupModule = asModule(groupTransform.code.replace(/from "react"/g,`from ${JSON.stringify(reactUrl)}`).replace(/import \{([^}]+)\} from "lucide-react";/,(_match,names)=>names.split(',').map(name=>`const ${name.trim()}=()=>null;`).join('')).replace(/import styles from "[^"]+";/,'const styles=new Proxy({},{get:(_,key)=>String(key)});').replace(/from ".\/TeamManagement.js"/g,`from ${JSON.stringify(import.meta.resolve('./TeamManagement.js'))}`));
const code = transformed.code.replace(/(^import\s+([\s\S]*?)\s+from\s*)(["'])([^"']+)\3/gm, (match, prefix, clause, quote, specifier) => {
  let target;
  if (specifier === "./TeamGroups.jsx") target = groupModule;
  else if (specifier === "react") target = reactUrl;
  else if (specifier === "lucide-react") {
    const names = clause.match(/\{([\s\S]*?)\}/)[1].split(",").map(name => name.trim()).filter(Boolean);
    target = asModule(`import React from ${JSON.stringify(reactUrl)};\n` + names.map(name => `export const ${name}=()=>React.createElement('span',{'aria-hidden':true});`).join("\n"));
  } else if (specifier.endsWith(".css")) target = asModule("export default new Proxy({}, {get: (_, key)=>String(key)});");
  else if (specifier.includes("SupabaseClients")) target = asModule("export default {};");
  else if (specifier === "../../Header/ProfileAvatar") target = avatarModule;
  else if (specifier === "../../Header/ProfileModal") target = asModule(`
    import React from ${JSON.stringify(reactUrl)};
    export default function ProfileModal({ mode, onClose }) {
      return React.createElement('section', { role: 'dialog', 'data-profile-editor': mode },
        React.createElement('button', { onClick: onClose, 'aria-label': 'Close profile editor' }, 'Close'));
    }
  `);
  else if (specifier === "../../Header/ProfilePhoto.js") target = import.meta.resolve("../../Header/ProfilePhoto.js");
  else if (specifier === "./TeamManagement.js") target = import.meta.resolve("./TeamManagement.js");
  else if (specifier === "./TeamData") target = asModule(`
    const fixture=globalThis.__checkitTeamTest;
    export const fetchInstitutionTeamMembers=async()=>{
      fixture.loads++;
      if(fixture.teamError) throw fixture.teamError;
      if(fixture.failRefresh && fixture.loads>1) throw new Error('Directory refresh unavailable');
      const result={...fixture, institutionId:'institute-a', members:fixture.members.filter(member=>member.assigned_institute).map(member=>({...member}))};
      if(fixture.directoryGate) await fixture.directoryGate;
      return result;
    };
    export const removeTeamMember=async(_client,id)=>{
      fixture.removeCalls.push(id);
      if(fixture.removalGate) await fixture.removalGate;
      if(fixture.removeError) throw fixture.removeError;
      fixture.members=fixture.members.filter(member=>member.id!==id);
    };
    export const inviteTeamMember=async(_client, invitation)=>{
      fixture.inviteCalls.push(invitation);
      if(fixture.inviteGate) await fixture.inviteGate;
      if(fixture.inviteError) throw fixture.inviteError;
      if(fixture.inviteFailures[invitation.email]) throw fixture.inviteFailures[invitation.email];
      return fixture.inviteResult;
    };
    export const fetchTeamWorkspace=async()=>{
      if(fixture.workspaceError) throw fixture.workspaceError;
      const permissions=fixture.actorPermissions || (['admin','checkit_admin'].includes(fixture.currentUserRole)?['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']:['analytics.read']);
      return {invite_users_version:fixture.inviteVersion??1,groups_version:1,can_manage_groups:permissions.includes('team.groups.manage'),group_catalog:fixture.groupCatalog,grantable_permissions:permissions,editable_role_ids:fixture.customRoles.map(role=>role.id),delegation_version:1,actor_permissions:fixture.actorPermissions || (['admin','checkit_admin'].includes(fixture.currentUserRole)?['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']:['analytics.read']),custom_roles:fixture.customRoles,role_assignments:fixture.roleAssignments,institutes:[{id:'institute-a',name:'First Institution'}],can_grant_all:fixture.canGrantAll,
        locations:fixture.locationOptions || [{kind:'campus',id:'campus-a',label:'Library',institute_id:'institute-a'},{kind:'building',id:'building-a',label:'Library / Main',institute_id:'institute-a',parent_id:'campus-a',parent_label:'Library'}], members:fixture.members.map(member=>fixture.grants.find(grant=>grant.id===member.id)||{id:member.id,access_mode:'all',locations:[],groups:[]})};
    };
    export const updateTeamMemberAccess=async(_client,id,access)=>{
      fixture.accessCalls.push({id,...access});
      if(fixture.accessGate) await fixture.accessGate;
      if(fixture.accessError) throw fixture.accessError;
      const saved={id,...access};fixture.grants=[...fixture.grants.filter(grant=>grant.id!==id),saved];return saved;
    };
    export const saveTeamRole=async(_client,role)=>{
      fixture.roleDefinitionCalls.push(role);
      if(fixture.roleDefinitionGate) await fixture.roleDefinitionGate;
      if(fixture.roleDefinitionError) throw fixture.roleDefinitionError;
      const saved={...role,id:role.id||'70000000-0000-0000-0000-000000000003',version:(role.version||0)+1};
      fixture.customRoles=[...fixture.customRoles.filter(entry=>entry.id!==saved.id),saved];return saved;
    };
    export const deleteTeamRole=async(_client,role,replacement)=>{
      if(fixture.roleDefinitionError) throw fixture.roleDefinitionError;
      fixture.archivedRoles.push(role.id);fixture.customRoles=fixture.customRoles.filter(entry=>entry.id!==role.id);
      fixture.roleAssignments=fixture.roleAssignments.map(entry=>entry.custom_role_id===role.id?{...entry,custom_role_id:replacement}:entry);
      return {id:role.id,archived:true,replacement_role_id:replacement,reassigned_count:1};
    };
    export const saveTeamGroup=async(_client,group)=>{
      fixture.groupSaveCalls.push(group);if(fixture.groupSaveGate)await fixture.groupSaveGate;if(fixture.groupError) throw fixture.groupError;
      const saved={...group,id:group.id||'new-group',version:(group.version||0)+1,scope_configured:true,editable:true};
      fixture.groupCatalog=[...fixture.groupCatalog.filter(entry=>entry.id!==saved.id),saved];return saved;
    };
    export const archiveTeamGroup=async(_client,group)=>{
      fixture.groupDeleteCalls.push(group.id);if(fixture.groupError) throw fixture.groupError;
      fixture.groupCatalog=fixture.groupCatalog.filter(entry=>entry.id!==group.id);
    };
    export const updateTeamMemberGroups=async(_client,id,groups)=>{
      fixture.groupCalls.push({id,groups});if(fixture.groupError) throw fixture.groupError;
      const selected=fixture.groupCatalog.filter(group=>groups.includes(group.name));
      const saved={id,groups,access_mode:'selected',locations:selected.flatMap(group=>group.locations)};
      fixture.grants=[...fixture.grants.filter(entry=>entry.id!==id),saved];return saved;
    };
    export const updateTeamMemberRole=async(_client,id,role)=>{
      fixture.roleCalls.push({id,role});
      if(fixture.roleGate) await fixture.roleGate;
      if(fixture.roleError) throw fixture.roleError;
      const customId = role.startsWith('custom:') ? role.slice(7) : null;
      const base = customId ? 'field_operator' : role;
      fixture.members=fixture.members.map(member=>member.id===id?{...member,role:base}:member);
      fixture.roleAssignments=[...fixture.roleAssignments.filter(member=>member.id!==id),...(customId?[{id,custom_role_id:customId}]:[])];
      return {...fixture.members.find(member=>member.id===id),custom_role_id:customId};
    };
  `);
  else throw new Error(`Unexpected import: ${specifier}`);
  return prefix + JSON.stringify(target);
});
const { default: TeamPage } = await import(asModule(code));
const { createRoot } = await import("react-dom/client");
let root;
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; reset(); });
after(() => dom.window.close());
const until = async check => {
  for (let index = 0; index < 50; index++) {
    if (check()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error("Team page did not settle");
};
const visibleMemberCount = () => fixture.members.filter(member => member.assigned_institute && member.role !== 'checkit_admin').length;
const mount = async () => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(React.createElement(TeamPage)));
  await until(() => document.querySelectorAll(".memberCard").length === visibleMemberCount());
};
const click = async selector => {
  const button = document.querySelector(selector);
  assert.ok(button, `Missing ${selector}`);
  await act(async () => button.click());
};
const enterName = async value => act(async () => {
  const input = document.getElementById("team-remove-name");
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
});
const submit = async () => act(async () => document.querySelector(".removalDialog form").dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));

const selectRole = async role => act(async () => {
  const select = document.getElementById('team-member-role');
  select.value = role;
  select.dispatchEvent(new dom.window.Event('change', {bubbles:true}));
});
const submitRole = async () => act(async () => document.querySelector('#team-member-form').dispatchEvent(new dom.window.Event('submit', {bubbles:true,cancelable:true})));

test('admins save a member role once and update the directory only after confirmation', async () => {
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  assert.deepEqual([...document.querySelectorAll('#team-member-role option')].map(option=>option.value), [customViewer,customOperator,'admin','checkit_admin']);
  await selectRole(customOperator);
  let release;
  fixture.roleGate = new Promise(resolve => { release=resolve; });
  try {
    await submitRole();
    await submitRole();
    assert.deepEqual(fixture.roleCalls,[{id:'member',role:customOperator}]);
    assert.equal(document.querySelector('#team-member-role').disabled,true);
    assert.equal(document.querySelector('.removeFromProfileButton').disabled,true);
    await click('[aria-label="Close member details"]');
    assert.ok(document.querySelector('.memberDetailsDialog[open]'));
    assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"] .roleBadge').textContent,'Viewer');
    await act(async()=>release());
    assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"] .roleBadge').textContent,'Field Operator');
    assert.equal(document.querySelector('.roleFeedback').textContent,'Changes saved');
    assert.equal(document.querySelector('.saveMemberButton').disabled,true);
  } finally { release(); }
});

test('a rejected role save preserves the existing role and allows retry', async () => {
  fixture.members[1].invitation_pending=true;
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await selectRole(customOperator);
  fixture.roleError=new Error('Only admins can manage team roles.');
  await submitRole();
  assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"] .roleBadge').textContent,'Viewer');
  assert.match(document.querySelector('.roleFeedback[role="alert"]').textContent,/Only admins/);
  assert.equal(document.getElementById('team-member-role').value,customOperator);
  fixture.roleError=null;
  await submitRole();
  await click('.resendInviteButton');
  assert.deepEqual(fixture.inviteCalls,[{email:'emily@example.test',role:'field_operator'}]);
});

test('switching browser tabs preserves unsaved member edits without reloading the directory', async () => {
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await selectRole(customOperator);
  const dialog = document.querySelector('.memberDetailsDialog');
  const loadedCalls = fixture.loads;
  await act(async () => {
    window.dispatchEvent(new dom.window.Event('blur'));
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    window.dispatchEvent(new dom.window.Event('focus'));
  });
  assert.equal(fixture.loads, loadedCalls);
  assert.equal(document.querySelector('.memberDetailsDialog'), dialog);
  assert.equal(document.getElementById('team-member-role').value, customOperator);
  await submitRole();
  assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"] .roleBadge').textContent, 'Field Operator');
});

test('self, protected admins, and pending removals have no role editor for institution admins', async () => {
  fixture.currentUserRole = 'admin'; fixture.members[0].role = 'admin';
  fixture.members[1].removal_pending=true;
  await mount();
  for (const name of ['Team Owner','Another Admin','Emily Thompson']) {
    await click(`[aria-label="View details for ${name}"]`);
    assert.equal(document.querySelector('.roleEditor'),null);
    await click('[aria-label="Close member details"]');
  }
  assert.deepEqual(fixture.roleCalls,[]);
});

for (const role of ['viewer','field_operator','checkit_field_operator']) test(`${role} cannot edit member roles`, async () => {
  fixture.currentUserRole=role;
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.roleEditor'),null);
});

test('CheckIt admins can assign every supported role to another elevated member', async () => {
  fixture.currentUserRole='checkit_admin';
  await mount();
  await click('[aria-label="View details for Another Admin"]');
  assert.deepEqual([...document.querySelectorAll('#team-member-role option')].map(option=>option.value), [customViewer,customOperator,'admin','checkit_admin']);
  await selectRole('checkit_admin');
  await submitRole();
  assert.deepEqual(fixture.roleCalls,[{id:'protected',role:'checkit_admin'}]);
  assert.equal(document.querySelector('[aria-label="View details for Another Admin"]'),null,'new System Admin profiles leave the directory');
});

const mockRemovalTimers = () => {
  const originalSetTimeout = window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  const scheduled = new Map();
  let nextId = 0;
  window.setTimeout = (callback, delay, ...args) => {
    if (![3000, 240].includes(delay)) return originalSetTimeout.call(window, callback, delay, ...args);
    const id = `removal-message-${++nextId}`;
    scheduled.set(id, { callback, delay });
    return id;
  };
  window.clearTimeout = id => {
    if (scheduled.delete(id)) return;
    originalClearTimeout.call(window, id);
  };
  return {
    scheduled,
    async advance(delay) {
      const callbacks = [...scheduled].filter(([, timer]) => timer.delay === delay);
      assert.ok(callbacks.length, `Expected a ${delay}ms timer`);
      await act(async () => {
        for (const [id, timer] of callbacks) { scheduled.delete(id); timer.callback(); }
      });
    },
    restore() { window.setTimeout = originalSetTimeout; window.clearTimeout = originalClearTimeout; },
  };
};

test("removal from member details waits for confirmation and updates the directory without a second fetch", async () => {
  const timers = mockRemovalTimers();
  await mount();
  fixture.failRefresh = true;
  let release;
  fixture.removalGate = new Promise(resolve => { release = resolve; });
  try {
    await click('[aria-label="View details for Emily Thompson"]');
    await click(".removeFromProfileButton");
    assert.ok(document.querySelector(".memberDetailsDialog[open]"));
    assert.ok(document.querySelector(".removalDialog[open]"));
    await enterName("Emily");
    assert.equal(document.querySelector('.removalDialog [type="submit"]').disabled, true);
    await enterName(" Emily Thompson ");
    assert.equal(document.querySelector('.removalDialog [type="submit"]').disabled, false);
    await submit();
    await backdropGesture('.removalDialog');
    assert.ok(document.querySelector('.removalDialog[open]'), 'a pending removal stays open');
    assert.equal(document.querySelectorAll(".memberCard").length, visibleMemberCount(), "membership remains until the server confirms removal");
    assert.equal(document.querySelector('.removalDialog [type="submit"]').disabled, true);
    await act(async () => release());
    await until(() => document.querySelector(".removalDialog") === null);
    assert.equal(document.querySelectorAll(".memberCard").length, visibleMemberCount());
    assert.equal(fixture.loads, 1, "a failed directory refresh cannot undo confirmed removal");
    assert.deepEqual(fixture.removeCalls, ["member"]);
    assert.match(document.querySelector('[role="status"]').textContent, /Emily Thompson was removed\./);
    await click('[aria-label="Dismiss removal message"]');
    assert.ok(document.querySelector('.removalNoticeClosing'), 'dismissal animates before removing the notice');
    assert.ok(document.querySelector('.removalSuccess'));
    await timers.advance(240);
    assert.equal(document.querySelector('.removalSuccess'), null);
    assert.equal(document.querySelectorAll('.memberCard').length, visibleMemberCount());
  } finally { release(); timers.restore(); }
});

test("a rejected removal keeps the member and shows the backend error", async () => {
  await mount();
  fixture.removeError = new Error("This member is still assigned to the team.");
  await click('[aria-label="Remove Emily Thompson from team"]');
  await enterName("Emily Thompson");
  await submit();
  assert.equal(document.querySelectorAll(".memberCard").length, visibleMemberCount());
  assert.ok(document.querySelector(".removalDialog[open]"));
  assert.match(document.querySelector('[role="alert"]').textContent, /still assigned/);
  assert.equal(document.querySelector('[role="status"]'), null);
  assert.equal(document.querySelector('.removalDialog [type="submit"]').disabled, false);
});

test("self-removal and protected admin removal remain unavailable", async () => {
  fixture.currentUserRole="admin"; fixture.members[0].role="admin";
  await mount();
  assert.equal(document.querySelector('[aria-label="Remove Team Owner from team"]'), null);
  assert.equal(document.querySelector('[aria-label="Remove Another Admin from team"]'), null);
  await click('[aria-label="View details for Another Admin"]');
  assert.equal(document.querySelector(".removeFromProfileButton"), null);
});

for (const targetRole of ["admin", "checkit_field_operator"]) test(`CheckIt admins can remove a ${targetRole} through member details`, async () => {
  fixture.currentUserRole = "checkit_admin";
  fixture.members[0].role = "checkit_admin";
  fixture.members[2].role = targetRole;
  await mount();
  assert.equal(document.querySelector('[aria-label="Remove Team Owner from team"]'), null);
  await click('[aria-label="View details for Another Admin"]');
  await click(".removeFromProfileButton");
  await enterName("Another Admin");
  await submit();
  await until(() => document.querySelector(".removalDialog") === null);
  assert.deepEqual(fixture.removeCalls, ["protected"]);
  assert.equal(document.querySelectorAll(".memberCard").length, visibleMemberCount());
});

const enterInviteEmail = async value => act(async () => {
  const input = document.querySelector('.inviteModal textarea');
  Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
const submitInvite = async () => act(async () => document.querySelector('.inviteModal form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));

test('a confirmed invitation shows success and leaves a usable native dialog', async () => {
  await mount();
  await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('.inviteModal').tagName, 'DIALOG');
  assert.ok(document.querySelector('.inviteModal').open);
  assert.equal(document.activeElement, document.querySelector('.inviteModal textarea'));
  await enterInviteEmail('New@Example.test');
  await submitInvite();
  assert.deepEqual(fixture.inviteCalls, [{ email: 'new@example.test', role: 'admin', assigned_institute: 'institute-a', access_mode: 'all', locations: [], groups: [] }]);
  assert.equal(document.querySelector('.inviteModal [role="status"]').textContent, 'Invited');
  assert.equal(document.querySelector('.inviteModal textarea').value, '');
  assert.equal(document.querySelector('.inviteModal [role="alert"]'), null);
  await click('.inviteModal [aria-label="Close"]');
  assert.equal(document.querySelector('.inviteModal'), null);
});

for (const flag of ['restored', 'reactivated']) test(`existing-account restoration uses the same concise confirmation (${flag})`, async () => {
  fixture.inviteResult = { ok: true, [flag]: true };
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('returning@example.test');
  await submitInvite();
  const message = document.querySelector('.inviteModal [role="status"]').textContent;
  assert.equal(message, 'Invited');
});

test('a directory refresh failure does not turn a delivered invitation into a sending failure', async () => {
  await mount();
  fixture.failRefresh = true;
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('new@example.test');
  await submitInvite();
  assert.equal(document.querySelector('.inviteModal [role="status"]').textContent, 'Invited');
  assert.equal(document.querySelector('.inviteModal [role="alert"]'), null);
  assert.equal(fixture.inviteCalls.length, 1);
});

test('delivery errors keep the email available for retry and never show success', async () => {
  fixture.inviteError = new Error('Supabase admin configuration is missing.');
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('new@example.test');
  await submitInvite();
  assert.equal(document.querySelector('.inviteModal textarea').value, 'new@example.test');
  assert.match(document.querySelector('.inviteModal [role="alert"]').textContent, /configuration is missing/);
  assert.equal(document.querySelector('.inviteModal [role="status"]'), null);
  assert.equal(fixture.loads, 1);
});

test('pending invitations cannot be submitted twice or closed mid-request', async () => {
  let release;
  fixture.inviteGate = new Promise(resolve => { release = resolve; });
  try {
    await mount();
    await click('[aria-label="Invite members"]');
    await enterInviteEmail('new@example.test');
    await submitInvite();
    await submitInvite();
    assert.equal(fixture.inviteCalls.length, 1);
    assert.ok(document.querySelector('.inviteModal textarea').disabled);
    assert.ok(document.querySelector('.inviteGroupField').disabled);
    assert.ok(document.querySelector('.inviteModal select').disabled);
    await backdropGesture('.inviteModal');
    assert.ok(document.querySelector('.inviteModal[open]'), 'a pending invitation stays open');
    await click('.inviteModal [aria-label="Close"]');
    assert.ok(document.querySelector('.inviteModal'));
    await act(async () => release());
    assert.equal(document.querySelector('.inviteModal [role="status"]').textContent, 'Invited');
  } finally { release(); }
});

const selectInviteRole = async value => act(async () => {
  const select = document.getElementById('team-invite-role');
  select.value = value;
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
});

test('member roles appear in one directory and in member details, including legacy viewer roles', async () => {
  fixture.members[1].role = 'user';
  fixture.members[2].role = 'field_operator';
  await mount();
  assert.equal(document.querySelectorAll('[aria-label="Team members"]').length, 1);
  assert.deepEqual([...document.querySelectorAll('.memberCard .roleBadge')].map(badge => badge.textContent).sort(), ['Field Operator', 'Viewer']);
  await click('[aria-label="View details for Emily Thompson"]');
  const role = [...document.querySelectorAll('.memberDetailsFields > div')].find(field => field.querySelector('dt').textContent === 'Role');
  assert.equal(role.querySelector('select').selectedOptions[0].textContent, 'Viewer');
  const groups=[...document.querySelectorAll('.memberDetailsFields > div')].find(field=>field.querySelector('dt').textContent==='Groups');
  assert.equal(groups.querySelector('dd').textContent,'No groups assigned');
});

test('regular admins can only invite Admins, with no role, institution or scope selectors', async () => {
  fixture.currentUserRole = 'admin'; fixture.members[0].role = 'admin';
  await mount(); await click('[aria-label="Invite members"]');
  assert.equal(document.getElementById('team-invite-role'), null);
  assert.equal(document.querySelector('[aria-label="Invite institution"]'), null);
  assert.equal(document.querySelector('.inviteModal [aria-label="Location access"]'), null);
  assert.equal(document.querySelector('.inviteModal [aria-label="Member groups"]'), null);
  await enterInviteEmail('admin@example.test'); await submitInvite();
  assert.deepEqual(fixture.inviteCalls, [{ email: 'admin@example.test', role: 'admin', assigned_institute: 'institute-a' }]);
});

for (const role of ['admin', 'checkit_admin']) test(`CheckIt admins can invite the permitted ${role} role`, async () => {
  fixture.currentUserRole = 'checkit_admin';
  fixture.members[0].role = 'checkit_admin';
  await mount();
  await click('[aria-label="Invite members"]');
  assert.deepEqual([...document.getElementById('team-invite-role').options].map(option => option.value), ['admin','checkit_admin',customViewer,customOperator]);
  await enterInviteEmail('member@example.test');
  await selectInviteRole(role);
  await submitInvite();
  assert.deepEqual(fixture.inviteCalls, [{ email: 'member@example.test', role, assigned_institute: 'institute-a', access_mode: 'all', locations: [], groups: [] }]);
});

test('a disallowed role injected into the invite selector is rejected before submission', async () => {
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('member@example.test');
  const option = document.createElement('option');
  option.value = 'field_operator';
  document.getElementById('team-invite-role').append(option);
  await selectInviteRole('field_operator');
  await submitInvite();
  assert.equal(fixture.inviteCalls.length, 0);
  assert.match(document.querySelector('.inviteModal [role="alert"]').textContent, /Choose a role you can assign/);
});

test('failed invitations preserve the selected role and reopening resets it to Viewer', async () => {
  fixture.inviteError = new Error('Delivery unavailable');
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('operator@example.test');
  await selectInviteRole('checkit_admin');
  await submitInvite();
  assert.equal(document.getElementById('team-invite-role').value, 'checkit_admin');
  await click('.inviteModal [aria-label="Close"]');
  await click('[aria-label="Invite members"]');
  assert.equal(document.getElementById('team-invite-role').value, 'admin');
});

test('viewers cannot open invitations', async () => {
  fixture.currentUserRole = 'viewer';
  fixture.members[0].role = 'viewer';
  await mount();
  assert.equal(document.querySelector('[aria-label="Invite members"]'), null);
});


test('invite dialog cancellation closes cleanly without sending an invitation', async () => {
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('member@example.test');
  await act(async () => document.querySelector('.inviteModal').dispatchEvent(new dom.window.Event('cancel', { cancelable: true })));
  assert.equal(document.querySelector('.inviteModal'), null);
  assert.equal(fixture.inviteCalls.length, 0);
  assert.equal(document.querySelectorAll('.memberCard').length, visibleMemberCount());
});

test('a profile keeps its avatar color when its details are opened', async () => {
  await mount();
  const button = document.querySelector('[aria-label="View details for Emily Thompson"]');
  const card = button.closest('.memberCard');
  const tone = card.getAttribute('data-member-tone');
  assert.ok(['forest', 'ocean', 'indigo', 'plum', 'amber', 'teal'].includes(tone));
  assert.equal(button.querySelector('.avatar').getAttribute('data-member-tone'), tone);
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.memberDetailsProfile .avatar').getAttribute('data-member-tone'), tone);
  assert.equal(document.getElementById('team-member-role').value, customViewer);
});

test('members can open their own photo editor from team details without stacked dialogs', async () => {
  fixture.currentUserRole = 'viewer';
  fixture.members[0].role = 'viewer';
  await mount();
  await click('[aria-label="View details for Team Owner"]');
  assert.ok(document.querySelector('.editProfileButton'));
  assert.equal(document.querySelector('.removeFromProfileButton'), null);
  await click('.editProfileButton');
  assert.equal(document.querySelector('.memberDetailsDialog'), null);
  assert.ok(document.querySelector('[data-profile-editor="edit"]'));
  await click('[aria-label="Close profile editor"]');
  assert.equal(document.querySelector('[data-profile-editor]'), null);
});

test('opening another member does not offer an editor for their photo', async () => {
  fixture.currentUserRole = 'checkit_admin';
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.editProfileButton'), null);
  assert.ok(document.querySelector('.removeFromProfileButton'));
  assert.equal(document.querySelector('[data-profile-editor]'), null);
});

const backdropGesture = async (selector, { down = [20, 20], up = down } = {}) => act(async () => {
  const dialog = document.querySelector(selector);
  assert.ok(dialog);
  dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300 });
  dialog.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: down[0], clientY: down[1] }));
  dialog.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: up[0], clientY: up[1] }));
});

test('clicking outside an invite closes it and clears the next invite without sending', async () => {
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('operator@example.test');
  await selectInviteRole('checkit_admin');
  await backdropGesture('.inviteModal');
  assert.equal(document.querySelector('.inviteModal'), null);
  assert.equal(fixture.inviteCalls.length, 0);
  await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('.inviteModal textarea').value, '');
  assert.equal(document.getElementById('team-invite-role').value, 'admin');
});

test('clicks inside dialog padding and drags from inside to outside retain the invite', async () => {
  await mount();
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('operator@example.test');
  await backdropGesture('.inviteModal', { down: [110, 110] });
  assert.ok(document.querySelector('.inviteModal[open]'));
  await backdropGesture('.inviteModal', { down: [200, 200], up: [20, 20] });
  assert.ok(document.querySelector('.inviteModal[open]'));
  await click('.inviteModal textarea');
  assert.equal(document.querySelector('.inviteModal textarea').value, 'operator@example.test');
});

test('outside clicks close profile details and removal confirmation without removing anyone', async () => {
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await backdropGesture('.memberDetailsDialog');
  assert.equal(document.querySelector('.memberDetailsDialog'), null);
  await click('[aria-label="Remove Emily Thompson from team"]');
  await backdropGesture('.removalDialog');
  assert.equal(document.querySelector('.removalDialog'), null);
  assert.ok(document.querySelector('.memberDetailsDialog[open]'));
  assert.equal(fixture.removeCalls.length, 0);
  assert.equal(document.querySelectorAll('.memberCard').length, visibleMemberCount());
});


test("uploaded photos appear on cards, member details, and removal confirmation without changing roles", async () => {
  fixture.members[1].avatar_url = 'https://photos.example/member.webp';
  fixture.members[1].avatar_path = 'member/original.webp';
  await mount();
  assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"] .avatar img').src, 'https://photos.example/member.webp');
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.memberDetailsDialog .avatar img').src, 'https://photos.example/member.webp');
  await act(async () => window.dispatchEvent(new window.CustomEvent('checkit:profile-updated', { detail: {
    id: 'member', avatar_path: 'member/new.webp', avatar_url: 'https://photos.example/new.webp', role: 'checkit_admin',
  } })));
  assert.equal(document.querySelector('.memberDetailsDialog .avatar img').src, 'https://photos.example/new.webp');
  assert.equal(document.getElementById('team-member-role').value, customViewer);
  await click('.removeFromProfileButton');
  assert.equal(document.querySelector('.removalDialog .avatar img').src, 'https://photos.example/new.webp');
});


test('the removal message fades and collapses after three seconds without changing the directory', async () => {
  const timers = mockRemovalTimers();
  try {
    await mount();
    await click('[aria-label="Remove Emily Thompson from team"]');
    await enterName('Emily Thompson');
    await submit();
    await until(() => document.querySelector('.removalSuccess'));
    assert.equal(timers.scheduled.size, 1);
    await timers.advance(3000);
    assert.ok(document.querySelector('.removalNoticeClosing'));
    assert.equal(document.querySelector('.removalNoticeClosing').getAttribute('aria-hidden'), 'true');
    assert.ok(document.querySelector('.removalSuccess'), 'the notice stays mounted during its exit');
    await timers.advance(240);
    assert.equal(document.querySelector('.removalNotice'), null);
    assert.equal(document.querySelectorAll('.memberCard').length, visibleMemberCount());
    assert.equal(timers.scheduled.size, 0, 'both timers are cleaned up');
  } finally { timers.restore(); }
});

test('a new removal replaces a closing notice without being cleared by its old exit timer', async () => {
  const timers = mockRemovalTimers();
  fixture.currentUserRole = 'checkit_admin';
  try {
    await mount();
    await click('[aria-label="Remove Emily Thompson from team"]');
    await enterName('Emily Thompson');
    await submit();
    await click('[aria-label="Dismiss removal message"]');
    assert.ok(document.querySelector('.removalNoticeClosing'));
    await click('[aria-label="Remove Another Admin from team"]');
    await enterName('Another Admin');
    await submit();
    assert.equal(document.querySelector('.removalNoticeClosing'), null);
    assert.match(document.querySelector('[role="status"]').textContent, /Another Admin was removed\./);
    assert.equal([...timers.scheduled.values()].some(timer => timer.delay === 240), false);
    await timers.advance(3000);
    await timers.advance(240);
    assert.equal(document.querySelector('.removalNotice'), null);
    assert.equal(document.querySelectorAll('.memberCard').length, visibleMemberCount());
  } finally { timers.restore(); }
});


test('resend is available for unfinished signup and uses the member’s existing email and role once', async () => {
  fixture.members[1].invitation_pending = true;
  fixture.members[1].role = 'field_operator';
  let release;
  fixture.inviteGate = new Promise(resolve => { release = resolve; });
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.resendInviteButton').textContent, 'Resend invite');
  try {
    await click('.resendInviteButton');
    await click('.resendInviteButton');
    assert.equal(document.querySelector('.resendInviteButton').disabled, true);
    assert.equal(document.querySelector('.removeFromProfileButton').disabled, true);
    assert.deepEqual(fixture.inviteCalls, [{ email: 'emily@example.test', role: 'field_operator' }]);
    await act(async () => release());
    await until(() => !document.querySelector('.resendInviteButton').disabled);
    assert.equal(document.querySelector('.memberDetailsDialog [role="status"]').textContent, 'Invited');
    assert.equal(document.querySelector('.memberDetailsDialog [role="alert"]'), null);
    assert.equal(fixture.loads, 2);
    await click('[aria-label="Close member details"]');
    await click('[aria-label="View details for Emily Thompson"]');
    assert.equal(document.querySelector('.memberDetailsDialog [role="status"]'), null);
  } finally { release(); }
});

test('resend failure remains retryable and does not show success', async () => {
  fixture.members[1].invitation_pending = true;
  fixture.inviteError = new Error('Please wait before sending another invite.');
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await click('.resendInviteButton');
  assert.match(document.querySelector('.memberDetailsDialog [role="alert"]').textContent, /Please wait/);
  assert.equal(document.querySelector('.memberDetailsDialog [role="status"]'), null);
  assert.equal(document.querySelector('.resendInviteButton').disabled, false);
  fixture.inviteError = null;
  await click('.resendInviteButton');
  assert.equal(document.querySelector('.memberDetailsDialog [role="status"]').textContent, 'Invited');
  assert.equal(document.querySelector('.memberDetailsDialog [role="alert"]'), null);
});

test('a refresh failure preserves confirmed resend success', async () => {
  fixture.members[1].invitation_pending = true;
  fixture.failRefresh = true;
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await click('.resendInviteButton');
  assert.equal(document.querySelector('.memberDetailsDialog [role="status"]').textContent, 'Invited');
  assert.equal(document.querySelector('.memberDetailsDialog [role="alert"]'), null);
});

test('a directory refresh removes resend when signup has completed', async () => {
  fixture.members[1].invitation_pending = true;
  let release;
  fixture.inviteGate = new Promise(resolve => { release = resolve; });
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await click('.resendInviteButton');
  fixture.members[1].invitation_pending = false;
  await act(async () => release());
  await until(() => !document.querySelector('.resendInviteButton'));
  assert.ok(document.querySelector('.memberDetailsDialog[open]'));
});

for (const kind of ['completed', 'viewer', 'protected', 'removing']) test(`resend is hidden for ${kind} accounts`, async () => {
  fixture.members[1].invitation_pending = kind !== 'completed';
  if (kind === 'viewer') fixture.currentUserRole = 'viewer';
  if (kind === 'protected') { fixture.currentUserRole = 'admin'; fixture.members[1].role = 'checkit_admin'; }
  if (kind === 'removing') fixture.members[1].removal_pending = true;
  await mount();
  if(kind==='protected') { assert.equal(document.querySelector('[aria-label="View details for Emily Thompson"]'),null); return; }
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('.resendInviteButton'), null);
  assert.equal(fixture.inviteCalls.length, 0);
});

test('closing a pending resend cannot show its result on a different profile', async () => {
  fixture.members[1].invitation_pending = true;
  let release;
  fixture.inviteGate = new Promise(resolve => { release = resolve; });
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  await click('.resendInviteButton');
  await click('[aria-label="Close member details"]');
  await click('[aria-label="View details for Another Admin"]');
  await act(async () => release());
  assert.equal(document.querySelector('.memberDetailsDialog [role="status"]'), null);
  assert.equal(document.querySelector('.memberDetailsDialog [role="alert"]'), null);
});


test('pending signup and awaiting first sign-in have distinct card and member statuses',async()=>{
 fixture.members[1].invitation_pending=true;
 await mount();
 const card=[...document.querySelectorAll('.memberCard')].find(item=>item.textContent.includes('Emily Thompson'));
 assert.equal(card.querySelector('.invitationBadge').textContent,'Pending invite');
 await click('[aria-label="View details for Emily Thompson"]');
 assert.equal(document.querySelector('.memberInvitationStatus').textContent,'Pending invite');
 assert.ok(document.querySelector('.resendInviteButton'));
 fixture.members[1].invitation_pending=false;fixture.members[1].access_status='awaiting_sign_in';
 await act(async()=>window.dispatchEvent(new window.Event('focus')));
 assert.equal(document.querySelector('.memberInvitationStatus').textContent,'Pending invite');
 await act(async()=>root.unmount());
 await mount();
 await click('[aria-label="View details for Emily Thompson"]');
 await until(()=>document.querySelector('.invitationBadge')?.textContent==='Awaiting sign-in');
 assert.equal(document.querySelector('.memberInvitationStatus').textContent,'Awaiting sign-in');
 assert.equal(document.querySelector('.resendInviteButton'),null);
});


test('the profile footer has one Save button for all member edits beside the invitation action', async () => {
  fixture.members[1].invitation_pending = true;
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  const footer = document.querySelector('.memberDetailsFooter');
  const save = footer.querySelector('.saveMemberButton');
  assert.equal(save.textContent.trim(), 'Save');
  assert.equal(document.querySelectorAll('.memberDetailsDialog button[type="submit"]').length, 1);
  assert.equal(document.querySelector('.saveAccessButton'), null);
  assert.ok(footer.querySelector('.resendInviteButton'));
  assert.equal(save.form, document.querySelector('#team-member-form'));
  assert.equal(save.disabled, true);
  await selectRole(customOperator);
  assert.equal(save.disabled, false);
  await click('.saveMemberButton');
  assert.deepEqual(fixture.roleCalls, [{ id: 'member', role: customOperator }]);
  assert.equal(save.disabled, true);
});

const changeControl = async (selector, value) => {
  const control=document.querySelector(selector);assert.ok(control,selector);
  if(control.tagName === 'SUMMARY') {
    const names=value.split(',').map(name=>name.trim()).filter(Boolean);
    const fieldset=control.closest('fieldset');
    if(!names.length) await act(async()=>fieldset.querySelector('[aria-label="No group"]').click());
    for(const name of names) {
      const input=[...fieldset.querySelectorAll('input[type="radio"]')].find(option=>option.getAttribute('aria-label')===`Group ${name}`);
      assert.ok(input, name);
      if(!input.checked) await act(async()=>input.click());
    }
    return;
  }
  await act(async()=>{
    const prototype=control.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:control.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(control,value);
    control.dispatchEvent(new dom.window.Event(control.tagName==='SELECT'?'change':'input',{bubbles:true}));
  });
};
test('the invite dialog keeps role choices without per-role descriptions',async()=>{
  await mount();await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('[aria-label="Role permissions"]'),null);
  assert.equal(document.querySelector('.bulkToggle'),null);
  assert.deepEqual([...document.querySelectorAll('#team-invite-role option')].map(option=>option.value),['admin','checkit_admin',customViewer,customOperator]);
});
test('the regular invite field accepts multiple emails, normalizes duplicates and show partial results while retaining only failed emails',async()=>{
  fixture.inviteFailures['failed@example.test']=new Error('Invite unavailable');
  await mount();await click('[aria-label="Invite members"]');
  await changeControl('textarea[aria-label="Email addresses"]','GOOD@example.test, good@example.test; failed@example.test');
  await submitInvite();
  assert.deepEqual(fixture.inviteCalls.map(call=>call.email),['good@example.test','failed@example.test']);
  assert.equal(document.querySelectorAll('.batchResults li').length,2);
  assert.equal(document.querySelector('textarea').value,'failed@example.test');
  assert.match(document.querySelector('.inviteSuccess').textContent,/1 invited/);
});
test('role editing stays inside the member profile and saves from its footer',async()=>{
  await mount();
  assert.equal(document.querySelectorAll('.memberCard select').length,0);
  assert.equal(document.querySelector('.memberDetailsDialog'),null);
  await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('#team-member-role',customOperator);
  await click('.saveMemberButton');
  assert.deepEqual(fixture.roleCalls,[{id:'member',role:customOperator}]);
  assert.match(document.querySelector('.memberDetailsDialog').textContent,/Changes saved/);
  assert.equal(document.querySelectorAll('.memberCard select').length,0);
});
test('system admins replace the selected group, then filter by that group',async()=>{
  await mount();await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('.memberAccessForm [aria-label="Location access"]','selected');
  await click('.memberAccessForm .locationChoices input[type="checkbox"]');
  await changeControl('.memberAccessForm [aria-label="Member groups"]','Library');
  await changeControl('.memberAccessForm [aria-label="Member groups"]','Facilities');
  assert.equal(document.querySelector('[aria-label="Group Library"]').checked,false);
  assert.equal(document.querySelector('[aria-label="Group Facilities"]').checked,true);
  await act(async()=>document.querySelector('#team-member-form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.deepEqual(fixture.accessCalls,[{id:'member',access_mode:'selected',locations:[{kind:'campus',id:'campus-a'}],groups:['Facilities']}]);
  assert.deepEqual([...document.querySelectorAll('[aria-label="Assigned groups"] li')].map(item=>item.textContent),['Facilities']);
  assert.match(document.querySelector('.roleFeedback').textContent,/Changes saved/);
  await click('[aria-label="Close member details"]');
  await changeControl('[aria-label="Filter by group"]','Facilities');
  assert.equal(document.querySelectorAll('.memberCard').length,1);
  assert.match(document.querySelector('.memberCard').textContent,/Emily/);
});

test('scoped regular admins can assign only custom roles inside their locations',async()=>{
  fixture.currentUserRole='admin'; fixture.members[0].role='admin';
  fixture.canGrantAll=false;
  fixture.locationOptions=[{kind:'building',id:'building-a',label:'Library / Main',institute_id:'institute-a',parent_id:'campus-a',parent_label:'Library'}];
  fixture.grants=[{id:'member',access_mode:'selected',locations:[{kind:'building',id:'building-a'}],groups:['Library']}];
  fixture.members[2].role='viewer';
  await mount();
  await click('[aria-label="View details for Emily Thompson"]');
  assert.deepEqual([...document.querySelector('#team-member-role').options].map(option=>option.value),[customViewer,customOperator]);
  assert.ok(document.querySelector('.memberAccessForm'));
  assert.equal(document.querySelector('[aria-label="Location access"]'),null);
  await click('[aria-label="Close member details"]');
  await click('[aria-label="View details for Another Admin"]');
  assert.equal(document.querySelector('#team-member-role'),null);
  assert.equal(document.querySelector('[aria-label="Remove Another Admin from team"]'),null);
});

test('missing invitation permission setup fails closed and Retry recovers',async()=>{
  fixture.workspaceError=new Error('Invitation permissions setup is not finished for this platform.');
  await mount();
  assert.equal(document.querySelector('[aria-label="Invite members"]'),null);
  assert.match(document.querySelector('.controlsNotice [role="alert"]').textContent,/setup is not finished/);
  assert.equal(fixture.inviteCalls.length,0);
  fixture.workspaceError=null;
  await click('.controlsNotice .retryControls');
  await until(()=>document.querySelector('[aria-label="Invite members"]'));
  await click('[aria-label="Invite members"]');
  await enterInviteEmail('first@example.test, second@example.test');
  assert.equal(document.querySelector('.inviteModal button[type="submit"]').disabled,false);
});

test('admins create a reusable role and can immediately assign it in a member profile', async () => {
  await mount(); await click('.manageRolesButton'); await click('.definitionAddButton');
  assert.ok(document.querySelector('.rolesModal').open);
  await changeControl('[aria-label="Custom role name"]', 'Library Manager');
  await click('[aria-label="Manage locations"]');
  await act(async () => document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.equal(fixture.roleDefinitionCalls.length, 1);
  assert.deepEqual(fixture.roleDefinitionCalls[0].permissions, ['analytics.read', 'locations.manage']);
  assert.equal(fixture.roleDefinitionCalls[0].institute_id, 'institute-a');
  await click('[aria-label="Close custom roles"]'); await click('[aria-label="View details for Emily Thompson"]');
  assert.ok([...document.querySelectorAll('#team-member-role option')].some(option => option.textContent === 'Library Manager'));
});

test('renaming a shared role updates its member badges and preserves individual location scopes', async () => {
  fixture.members[2].role = 'viewer';
  fixture.roleAssignments.push({ id: 'protected', custom_role_id: viewerRoleId });
  fixture.grants = [{ id: 'member', access_mode: 'selected', locations: [{ kind: 'building', id: 'building-a' }], groups: ['Library'] }];
  await mount(); await click('.manageRolesButton');
  await changeControl('[aria-label="Custom role to edit"]', viewerRoleId);
  await changeControl('[aria-label="Custom role name"]', 'Library Analyst');
  await act(async () => document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.equal(fixture.roleDefinitionCalls[0].version, 1);
  await click('[aria-label="Close custom roles"]');
  assert.equal([...document.querySelectorAll('.memberCard .roleBadge')].filter(badge => badge.textContent === 'Library Analyst').length, 2);
  assert.equal(fixture.accessCalls.length, 0); assert.equal(fixture.roleCalls.length, 0);
  assert.equal(fixture.grants[0].access_mode, 'selected');
});

test('role definition errors preserve the draft and assigned roles cannot be deleted through an error', async () => {
  fixture.roleDefinitionError = new Error('This role affects members outside your locations.');
  await mount(); await click('.manageRolesButton');
  await changeControl('[aria-label="Custom role to edit"]', viewerRoleId);
  await changeControl('[aria-label="Custom role name"]', 'Renamed draft');
  await act(async () => document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.match(document.querySelector('.rolesModal [role="alert"]').textContent, /outside your locations/);
  assert.equal(document.querySelector('[aria-label="Custom role name"]').value, 'Renamed draft');
  await click('.customRoleActions .removeFromProfileButton');
  assert.equal(fixture.archivedRoles.length, 0);
  assert.equal(document.querySelector('[aria-label="Custom role name"]').value, 'Renamed draft');
});

test('role choices are institution-bound and members cannot open role management', async () => {
  fixture.customRoles.push({ id: 'foreign', institute_id: 'institute-b', name: 'Foreign Role', permissions: ['analytics.read'], version: 1 });
  await mount(); await click('[aria-label="Invite members"]');
  assert.ok(!document.querySelector('#team-invite-role').textContent.includes('Foreign Role'));
  await act(async () => root.unmount()); root = null;
  fixture.currentUserRole = 'field_operator'; fixture.members[0].role = 'field_operator';
  await mount(); assert.equal(document.querySelector('.manageRolesButton'), null);
});

test('System Admin invitations include available reusable roles and default to regular Admin', async () => {
  fixture.customRoles = fixture.customRoles.filter(role => role.id !== viewerRoleId);
  await mount(); await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('#team-invite-role').value, 'admin');
  assert.deepEqual([...document.querySelector('#team-invite-role').options].map(option => option.value), ['admin','checkit_admin',customOperator]);
  await enterInviteEmail('new@example.test'); await submitInvite();
  assert.equal(fixture.inviteCalls[0].role, 'admin');
  assert.equal(fixture.inviteCalls[0].custom_role_id, undefined);
});

test('one Save applies role, locations and groups together', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('.memberAccessForm [aria-label="Location access"]', 'selected');
  await click('.memberAccessForm .locationChoices input[type="checkbox"]');
  await changeControl('.memberAccessForm [aria-label="Member groups"]', 'Library');
  await selectRole(customOperator); await click('.saveMemberButton');
  assert.deepEqual(fixture.roleCalls, [{ id: 'member', role: customOperator }]);
  assert.deepEqual(fixture.accessCalls, [{ id: 'member', access_mode: 'selected', locations: [{ kind: 'campus', id: 'campus-a' }], groups: ['Library'] }]);
  assert.equal(document.querySelector('.saveMemberButton').disabled, true);
  assert.equal(document.querySelector('.memberAccessForm [aria-label="Group Library"]').checked, true);
});

test('a failed access save retains the draft and retry only saves outstanding edits', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('.memberAccessForm [aria-label="Member groups"]', 'Facilities');
  await selectRole(customOperator);
  fixture.accessError = new Error('Try again.');
  await click('.saveMemberButton');
  assert.match(document.querySelector('.roleFeedback[role="alert"]').textContent, /Role saved.*Access and groups could not be saved/);
  assert.equal(document.querySelector('#team-member-role').value, customOperator);
  assert.equal(document.querySelector('[aria-label="Group Facilities"]').checked, true);
  assert.equal(document.querySelector('.saveMemberButton').disabled, false);
  fixture.accessError = null;
  await click('.saveMemberButton');
  assert.equal(fixture.roleCalls.length, 1);
  assert.equal(fixture.accessCalls.length, 2);
  assert.equal(document.querySelector('.saveMemberButton').disabled, true);
});

test('an empty direct scope is rejected before changing the role', async () => {
  await mount();await click('[aria-label="View details for Emily Thompson"]');
  await selectRole(customOperator);await changeControl('[aria-label="Location access"]','selected');
  await click('.saveMemberButton');
  assert.match(document.querySelector('.roleFeedback[role="alert"]').textContent,/Choose at least one location/);
  assert.equal(fixture.roleCalls.length,0);assert.equal(fixture.accessCalls.length,0);
});

test('a failed role change keeps all profile drafts for the same Save retry', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await selectRole(customOperator);
  await changeControl('[aria-label="Member groups"]', 'Library');
  fixture.roleError = new Error('Role unavailable');
  await click('.saveMemberButton');
  assert.equal(fixture.accessCalls.length, 0);
  assert.equal(document.querySelector('[aria-label="Group Library"]').checked, true);
  fixture.roleError = null;
  await click('.saveMemberButton');
  assert.equal(fixture.accessCalls.length, 1);
  assert.equal(document.querySelector('.saveMemberButton').disabled, true);
});

test('selected locations become all locations when saving a System Admin promotion with groups', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('[aria-label="Location access"]', 'selected');
  await click('.locationChoices input[type="checkbox"]');
  await changeControl('[aria-label="Member groups"]', 'Facilities');
  await selectRole('checkit_admin');
  assert.equal(document.querySelector('[aria-label="Location access"]').disabled, true);
  assert.equal(document.querySelector('.locationChoices'), null);
  await click('.saveMemberButton');
  assert.deepEqual(fixture.accessCalls[0], { id: 'member', access_mode: 'all', locations: [], groups: [] });
});

test('regular admins manage custom roles while protected levels, scope edits and removal stay hidden', async () => {
  fixture.currentUserRole = 'admin'; fixture.members[0].role = 'admin';
  await mount();
  assert.ok(document.querySelector('.manageRolesButton'));
  assert.equal(document.querySelectorAll('.removeMemberButton').length, 0);
  await click('[aria-label="View details for Emily Thompson"]');
  assert.ok(document.querySelector('#team-member-form'));
  assert.deepEqual([...document.querySelector('#team-member-role').options].map(option=>option.value),[customViewer,customOperator]);
  assert.ok(document.querySelector('[aria-label="Member groups"]'));
  assert.equal(document.querySelector('[aria-label="Location access"]'),null);
  assert.ok(document.querySelector('.saveMemberButton'));
  assert.equal(document.querySelector('.removeFromProfileButton'), null);
});


test('regular admins can resend a pending Admin invitation inside their scope without member-editing controls', async () => {
  fixture.currentUserRole = 'admin'; fixture.members[0].role = 'admin';
  fixture.members[1].role = 'admin'; fixture.members[1].invitation_pending = true;
  fixture.canGrantAll = false;
  fixture.locationOptions = [{ kind: 'building', id: 'building-a', label: 'Library / Main', institute_id: 'institute-a',parent_id:'campus-a',parent_label:'Library' }];
  fixture.grants = [{ id: 'member', access_mode: 'selected', locations: [{ kind: 'building', id: 'building-a' }], groups: [] }];
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  assert.ok(document.querySelector('.resendInviteButton'));
  assert.equal(document.querySelector('.removeFromProfileButton'), null);
  assert.equal(document.querySelector('.saveMemberButton'), null);
  assert.equal(document.querySelector('.memberAccessForm'), null);
  await click('.resendInviteButton');
  assert.deepEqual(fixture.inviteCalls, [{ email: 'emily@example.test', role: 'admin' }]);
  assert.match(document.querySelector('.resendFeedback').textContent, /Invited/);
});

for (const boundary of ['wider scope', 'foreign location', 'foreign institution', 'custom role', 'completed signup']) {
  test(`regular admins cannot resend an invitation with ${boundary}`, async () => {
    fixture.currentUserRole = 'admin'; fixture.members[0].role = 'admin';
    fixture.members[1].role = 'admin'; fixture.members[1].invitation_pending = true;
    fixture.canGrantAll = false;
    fixture.locationOptions = [{ kind: 'building', id: 'building-a', label: 'Library / Main', institute_id: 'institute-a',parent_id:'campus-a',parent_label:'Library' }];
    fixture.grants = [{ id: 'member', access_mode: 'selected', locations: [{ kind: 'building', id: 'building-a' }], groups: [] }];
    if (boundary === 'wider scope') fixture.grants[0].access_mode = 'all';
    if (boundary === 'foreign location') fixture.grants[0].locations[0].id = 'building-b';
    if (boundary === 'foreign institution') fixture.members[1].assigned_institute = 'institute-b';
    if (boundary === 'custom role') fixture.members[1].role = 'field_operator';
    if (boundary === 'completed signup') fixture.members[1].invitation_pending = false;
    await mount(); await click('[aria-label="View details for Emily Thompson"]');
    assert.equal(document.querySelector('.resendInviteButton'), null);
    assert.equal(document.querySelector('.removeFromProfileButton'), null);
    assert.equal(fixture.inviteCalls.length, 0);
  });
}


test('location scope shows names independently from organizational groups', async () => {
  fixture.grants=[{id:'member',access_mode:'selected',locations:[{kind:'building',id:'building-a'}],groups:['Library']}];
  await mount();
  const card=[...document.querySelectorAll('.memberCard')].find(card=>card.textContent.includes('Emily'));
  assert.match(card.querySelector('.memberScope').textContent,/1 location.*Library \/ Main/);
  assert.equal(card.querySelector('.groupBadges').textContent,'Library');
  await click('[aria-label="View details for Emily Thompson"]');
  assert.match(document.querySelector('[aria-label="Member location access"]').textContent,/Library \/ Main/);
  assert.equal(document.querySelector('.scopeList .locationKind').textContent,'Building');
  assert.equal(document.querySelector('.scopeEditor').open,false);
});

test('location types have independent searchable dropdowns that retain selections', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('.memberAccessForm [aria-label="Location access"]','selected');
  const dropdowns = [...document.querySelectorAll('.locationChoices .locationDropdown')];
  assert.equal(dropdowns.length, 2);
  assert.ok(dropdowns.every(dropdown => !dropdown.open));
  await click('.locationDropdown summary');
  assert.equal(dropdowns[0].open, true);
  await click('.locationDropdown input[type="checkbox"]');
  await changeControl('.locationDropdown input[type="search"]','No match');
  assert.match(dropdowns[0].textContent,/No matching locations/);
  assert.match(dropdowns[0].querySelector('summary').textContent,/1 selected/);
  await click('.locationDropdown summary');
  assert.equal(dropdowns[0].open, false);
  await changeControl('.locationDropdown input[type="search"]', 'Library');
  assert.equal(dropdowns[0].querySelector('input[type="checkbox"]').checked, true);
  await click('[aria-label="All buildings in Library"]');
  await click('.saveMemberButton');
  assert.deepEqual(fixture.accessCalls[0].locations,[{kind:'campus',id:'campus-a'}]);
});

test('inviting members uses the same location dropdowns', async () => {
  await mount(); await click('[aria-label="Invite members"]');
  await changeControl('[aria-label="Location access"]', 'selected');
  assert.equal(document.querySelectorAll('.inviteModal .locationChoices .locationDropdown').length, 2);
  await click('.locationDropdown summary');
  await click('.locationDropdown input[type="checkbox"]');
  await click('[aria-label="All buildings in Library"]');
  await enterInviteEmail('new@example.test'); await submitInvite();
  assert.deepEqual(fixture.inviteCalls[0].locations, [{ kind: 'campus', id: 'campus-a' }]);
});

test('members appear alphabetically in each assigned group with Members last', async () => {
  fixture.grants = [
    { id: 'owner', access_mode: 'all', locations: [], groups: ['Library'] },
    { id: 'member', access_mode: 'all', locations: [], groups: ['Library', 'Facilities'] },
  ];
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(TeamPage)));
  await until(() => document.querySelectorAll('.memberGroup').length === 3);
  const sections = [...document.querySelectorAll('.memberGroup')];
  assert.deepEqual(sections.map(section => section.querySelector('h3').textContent), ['Facilities', 'Library', 'Members']);
  assert.deepEqual([...sections[1].querySelectorAll('.memberName')].map(name => name.textContent), ['Emily Thompson']);
  assert.match(document.querySelector('.directoryHeading .countPill').textContent, /2 members/);
  await changeControl('[aria-label="Filter by group"]', 'Library');
  assert.equal(document.querySelectorAll('.memberGroup').length, 1);
  assert.equal(document.querySelectorAll('.memberCard').length, 1);
  await changeControl('[aria-label="Search members by name or email"]', 'Emily');
  assert.equal(document.querySelectorAll('.memberCard').length, 1);
});

test('regular admins create and assign reusable custom roles without an institution or admin-level selector', async () => {
  fixture.currentUserRole='admin'; fixture.members[0].role='admin';
  await mount(); await click('.manageRolesButton'); await click('.definitionAddButton');
  assert.equal(document.querySelector('[aria-label="Role institution"]'),null);
  await changeControl('[aria-label="Custom role name"]','Library Manager');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.roleDefinitionCalls[0].institute_id,'institute-a');
  await click('[aria-label="Close custom roles"]');
  await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('#team-member-role','custom:70000000-0000-0000-0000-000000000003');
  await click('.saveMemberButton');
  assert.equal(fixture.roleCalls[0].role,'custom:70000000-0000-0000-0000-000000000003');
  assert.equal(document.querySelector('.removeFromProfileButton'),null);
});


test('a pending combined save locks edits and duplicate submissions until access is confirmed', async () => {
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await selectRole(customOperator);
  await changeControl('[aria-label="Member groups"]', 'Library');
  let release;
  fixture.accessGate = new Promise(resolve => { release = resolve; });
  try {
    await click('.saveMemberButton');
    await submitRole();
    assert.equal(fixture.roleCalls.length, 1);
    assert.equal(fixture.accessCalls.length, 1);
    assert.equal(document.querySelector('[aria-label="Member groups"]').getAttribute('aria-disabled'), 'true');
    assert.equal(document.querySelector('.saveMemberButton').disabled, true);
    await click('[aria-label="Close member details"]');
    assert.ok(document.querySelector('.memberDetailsDialog[open]'));
    await act(async () => release());
    assert.equal(document.querySelector('.roleFeedback').textContent, 'Changes saved');
  } finally { release(); }
});


test('an assign-only supervisor can assign approved roles without editing definitions or scopes', async () => {
  fixture.currentUserRole = 'field_operator'; fixture.members[0].role = 'field_operator';
  fixture.actorPermissions = ['analytics.read', 'team.roles.assign'];
  fixture.customRoles = fixture.customRoles.filter(role => role.id !== operatorRoleId);
  fixture.customRoles.push({ id: 'approved', institute_id: 'institute-a', name: 'Approved Analyst', permissions: ['analytics.read'], version: 1 });
  await mount();
  assert.equal(document.querySelector('.manageRolesButton'), null);
  await click('[aria-label="View details for Emily Thompson"]');
  assert.ok(document.querySelector('#team-member-role'));
  assert.equal(document.querySelector('.memberAccessForm'), null);
  assert.equal(document.querySelector('.removeFromProfileButton'), null);
  assert.deepEqual([...document.querySelector('#team-member-role').options].map(option => option.value), [customViewer, 'custom:approved']);
  await changeControl('#team-member-role', 'custom:approved');
  await click('.saveMemberButton');
  assert.deepEqual(fixture.roleCalls, [{ id: 'member', role: 'custom:approved' }]);
  await click('[aria-label="Close member details"]');
  await click('[aria-label="View details for Another Admin"]');
  assert.equal(document.querySelector('#team-member-role'), null);
});

test('a definition editor can edit roles without assigning members, inviting or editing their own authority', async () => {
  fixture.currentUserRole = 'field_operator'; fixture.members[0].role = 'field_operator';
  fixture.actorPermissions = ['analytics.read', 'team.roles.manage'];
  await mount();
  assert.equal(document.querySelector('[aria-label="Invite members"]'), null);
  await click('.manageRolesButton'); await click('.definitionAddButton');
  assert.equal(document.querySelector('[aria-label="Assign roles"]'), null);
  assert.equal(document.querySelector('[aria-label="Manage roles"]'), null, 'legacy partial authority cannot delegate the combined permission');
  await click('[aria-label="Close custom roles"]');
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('#team-member-role'), null);
});

test('delegates cannot manage members whose current permissions exceed their own', async () => {
  fixture.currentUserRole = 'field_operator'; fixture.members[0].role = 'field_operator';
  fixture.actorPermissions = ['analytics.read', 'team.roles.assign'];
  fixture.roleAssignments = [{ id: 'member', custom_role_id: operatorRoleId }];
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('#team-member-role'), null);
  assert.equal(document.querySelector('.saveMemberButton'), null);
});


test('a directory timeout offers Retry and recovers without a page reload', async () => {
  fixture.teamError = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(TeamPage)));
  await until(() => document.querySelector('.stateBox[role="alert"]'));
  assert.match(document.querySelector('.stateBox').textContent, /took too long/);
  fixture.teamError = null;
  await click('.stateBox .retryControls');
  await until(() => document.querySelectorAll('.memberCard').length === visibleMemberCount());
  assert.equal(document.querySelector('.stateBox[role="alert"]'), null);
});


test('Select all permissions includes each allowed permission and clearing keeps required analytics', async () => {
  await mount(); await click('.manageRolesButton'); await click('.definitionAddButton');
  const all = document.querySelector('[aria-label="Select all permissions"]');
  assert.equal(all.checked, false);
  assert.equal(all.indeterminate, true);
  await click('[aria-label="Select all permissions"]');
  assert.equal(all.checked, true);
  assert.equal(all.indeterminate, false);
  assert.ok([...document.querySelectorAll('.rolePermissionChoices input')].every(input => input.checked));
  await click('[aria-label="Manage locations"]');
  assert.equal(all.checked, false);
  assert.equal(all.indeterminate, true);
  await click('[aria-label="Select all permissions"]');
  await click('[aria-label="Select all permissions"]');
  assert.equal(document.querySelector('[aria-label="View analytics"]').checked, true);
  assert.equal(document.querySelector('[aria-label="View analytics"]').disabled, true);
  assert.ok([...document.querySelectorAll('.rolePermissionChoices input')].filter(input => input !== all && input.getAttribute('aria-label') !== 'View analytics').every(input => !input.checked));
});

test('Select all only grants permissions within the definition editor’s authority', async () => {
  fixture.currentUserRole = 'field_operator'; fixture.members[0].role = 'field_operator';
  fixture.actorPermissions = ['analytics.read', 'team.roles.manage'];
  await mount(); await click('.manageRolesButton'); await click('.definitionAddButton');
  await changeControl('[aria-label="Custom role name"]', 'Scoped Role');
  await click('[aria-label="Select all permissions"]');
  assert.equal(document.querySelector('[aria-label="Assign roles"]'), null);
  assert.equal(document.querySelector('[aria-label="Manage locations"]'), null);
  await act(async () => document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.deepEqual(fixture.roleDefinitionCalls[0].permissions, ['analytics.read']);
});


test('group filters contain only actual groups belonging to directory members', async () => {
  fixture.grants = [
    { id: 'owner', access_mode: 'all', locations: [], groups: ['Operations'] },
    { id: 'member', access_mode: 'all', locations: [], groups: ['Operations'] },
    { id: 'hidden', access_mode: 'all', locations: [], groups: ['Hidden Group'] },
  ];
  fixture.members.push({ id: 'hidden', full_name: 'Hidden Person', role: 'viewer', assigned_institute: null });
  await mount();
  assert.deepEqual([...document.querySelector('[aria-label="Filter by group"]').options].map(option => option.textContent), ['All groups', 'Operations']);
});

test('group options follow the current search and disappear when no matching group exists', async () => {
  fixture.grants = [
    { id: 'owner', access_mode: 'all', locations: [], groups: ['Operations'] },
    { id: 'member', access_mode: 'all', locations: [], groups: ['Research'] },
  ];
  await mount();
  const options = () => [...document.querySelector('[aria-label="Filter by group"]').options].map(option => option.textContent);
  assert.deepEqual(options(), ['All groups', 'Research']);
  await changeControl('[aria-label="Search members by name or email"]', 'Emily');
  assert.deepEqual(options(), ['All groups', 'Research']);
  await changeControl('[aria-label="Search members by name or email"]', 'No matching person');
  assert.deepEqual(options(), ['All groups']);
});

test('a group filter resets when its last visible member is removed', async () => {
  fixture.grants = [{ id: 'member', access_mode: 'all', locations: [], groups: ['Research'] }];
  await mount();
  await changeControl('[aria-label="Filter by group"]', 'Research');
  assert.equal(document.querySelectorAll('.memberCard').length, 1);
  await click('[aria-label="View details for Emily Thompson"]');
  await click('.removeFromProfileButton');
  await enterName('Emily Thompson');
  await submit();
  await until(() => document.querySelectorAll('.memberCard').length === visibleMemberCount());
  assert.equal(document.querySelector('[aria-label="Filter by group"]').value, '');
  assert.deepEqual([...document.querySelector('[aria-label="Filter by group"]').options].map(option => option.textContent), ['All groups']);
});


test('invite groups use an optional dropdown with only existing institution groups', async () => {
  fixture.grants = [
    { id: 'owner', access_mode: 'all', locations: [], groups: ['Operations'] },
    { id: 'member', access_mode: 'all', locations: [], groups: ['Research'] },
    { id: 'protected', access_mode: 'all', locations: [], groups: ['Foreign Group'] },
  ];
  fixture.members[2].assigned_institute = 'institute-b';
  fixture.groupCatalog=['Operations','Research'].map(name=>({id:name,name,institute_id:'institute-a',scope_configured:true,access_mode:'all',locations:[],editable:true,version:1}));
  await mount(); await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('.inviteModal [aria-label="Member groups"]'), null);
  assert.deepEqual([...document.querySelectorAll('.inviteGroupField input')].map(input => input.getAttribute('aria-label')), ['No group', 'Group Operations', 'Group Research']);
  await click('[aria-label="Invite groups"]');
  await click('[aria-label="Group Research"]');
  await click('[aria-label="Group Operations"]');
  assert.equal(document.querySelector('[aria-label="Group Research"]').checked,false);
  await enterInviteEmail('new@example.test'); await submitInvite();
  assert.deepEqual(fixture.inviteCalls[0].groups, ['Operations']);
});

test('an institution with no groups can still send an invitation without group membership', async () => {
  fixture.groupCatalog=[];
  await mount(); await click('[aria-label="Invite members"]');
  assert.match(document.querySelector('.inviteGroupField').textContent, /No groups available/);
  assert.equal(document.querySelectorAll('.inviteGroupField input').length, 1);
  assert.equal(document.querySelector('[aria-label="No group"]').checked,true);
  await enterInviteEmail('new@example.test'); await submitInvite();
  assert.deepEqual(fixture.inviteCalls[0].groups, []);
});

test('deleting an assigned institution role requires a replacement and updates its members', async () => {
  await mount(); await click('.manageRolesButton');
  await changeControl('[aria-label="Custom role to edit"]', viewerRoleId);
  await click('.customRoleActions .removeFromProfileButton');
  assert.equal(document.querySelector('.customRoleActions .removeFromProfileButton').disabled, true);
  assert.equal(fixture.archivedRoles.length, 0);
  await changeControl('[aria-label="Replacement role"]', operatorRoleId);
  await click('.customRoleActions .removeFromProfileButton');
  assert.deepEqual(fixture.archivedRoles, [viewerRoleId]);
  assert.equal(fixture.roleAssignments[0].custom_role_id, operatorRoleId);
  assert.equal([...document.querySelector('[aria-label="Custom role to edit"]').options].some(option=>option.value===viewerRoleId), false);
});

test('Manage groups creates a scoped reusable group that becomes a member dropdown option', async () => {
  fixture.groupCatalog=[];
  await mount(); await click('.manageGroupsButton'); await click('.definitionAddButton');
  assert.equal(document.querySelector('[aria-labelledby="team-groups-title"]').open, true);
  await changeControl('[aria-label="Group name"]', 'Building Team');
  await changeControl('[aria-label="Group location access"]', 'selected');
  await click('.groupDefinition input[type="checkbox"]');
  await click('[aria-label="All buildings in Library"]');
  await act(async()=>document.querySelector('[aria-labelledby="team-groups-title"] form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.groupSaveCalls.length, 1);
  assert.deepEqual(fixture.groupSaveCalls[0].locations,[{kind:'campus',id:'campus-a'}]);
  await click('[aria-label="Close manage groups"]');
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('input[aria-label="Member groups"]'), null);
  await click('[aria-label="Group Building Team"]'); await click('.saveMemberButton');
  assert.deepEqual(fixture.accessCalls[0].groups,['Building Team']);
  assert.deepEqual(fixture.accessCalls[0].locations,[{kind:'campus',id:'campus-a'}]);
});

test('regular admins save group membership without direct location controls', async () => {
  fixture.currentUserRole='admin'; fixture.members[0].role='admin';
  await mount();await click('[aria-label="View details for Emily Thompson"]');
  assert.equal(document.querySelector('[aria-label="Location access"]'),null);
  await click('[aria-label="Group Library"]');
  assert.equal(document.querySelector('.saveMemberButton').disabled,false);
  await click('.saveMemberButton');
  assert.deepEqual(fixture.groupCalls,[{id:'member',groups:['Library']}]);
  assert.deepEqual([...document.querySelectorAll('[aria-label="Assigned groups"] li')].map(item=>item.textContent),['Library']);
  assert.equal(fixture.accessCalls.length,0);
  assert.equal(document.querySelector('.saveMemberButton').disabled,true);
});

test('group deletion errors keep the definition and do not show success', async () => {
  await mount();await click('.manageGroupsButton');
  await changeControl('[aria-label="Group to edit"]','group-0');
  fixture.groupError=new Error('Reassign members first.');
  await click('.customRoleActions .removeFromProfileButton');
  assert.equal(fixture.groupDeleteCalls.length,0);
  await click('.customRoleActions .removeFromProfileButton');
  assert.match(document.querySelector('[role="alert"]').textContent,/Reassign members/);
  assert.equal(document.querySelector('[aria-label="Group to edit"]').value,'group-0');
});

test('role management shows the existing catalog before opening an explicit Add form', async () => {
  await mount();await click('.manageRolesButton');
  assert.deepEqual([...document.querySelector('[aria-label="Custom role to edit"]').options].slice(1).map(option=>option.value).sort(),[viewerRoleId,operatorRoleId].sort());
  assert.equal(document.querySelector('[aria-label="Custom role name"]'),null);
  assert.equal(document.querySelector('.rolesModal .saveMemberButton'),null);
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.roleDefinitionCalls.length,0);
  await changeControl('[aria-label="Custom role to edit"]',operatorRoleId);
  assert.ok(document.querySelector('.customRoleActions .removeFromProfileButton'));
  await click('.definitionAddButton');
  assert.equal(document.querySelector('[aria-label="Custom role name"]').value,'');
  assert.equal(document.querySelector('[aria-label="Manage locations"]').checked,false);
  assert.equal(document.querySelector('.customRoleActions .removeFromProfileButton'),null);
});

test('group management shows existing groups first and starts new groups with an explicit selected scope', async () => {
  await mount();await click('.manageGroupsButton');
  assert.equal(document.querySelectorAll('[aria-label="Group to edit"] option').length,3);
  assert.equal(document.querySelector('[aria-label="Group name"]'),null);
  assert.equal(document.querySelector('.rolesModal .saveMemberButton'),null);
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.groupSaveCalls.length,0);
  await changeControl('[aria-label="Group to edit"]','group-0');
  assert.ok(document.querySelector('.customRoleActions .removeFromProfileButton'));
  await click('.definitionAddButton');
  assert.equal(document.querySelector('[aria-label="Group name"]').value,'');
  assert.equal(document.querySelector('[aria-label="Group location access"]').value,'selected');
  await changeControl('[aria-label="Group name"]','New scoped group');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.groupSaveCalls.length,0);
  assert.match(document.querySelector('[role="alert"]').textContent,/Choose at least one location/);
});


test('profile building choices follow selected areas and remove hidden grants', async () => {
  fixture.locationOptions=[
    {kind:'campus',id:'campus-a',label:'Library',institute_id:'institute-a'},
    {kind:'campus',id:'campus-b',label:'Science',institute_id:'institute-a'},
    {kind:'building',id:'building-a',label:'Library / Main',parent_id:'campus-a',parent_label:'Library',institute_id:'institute-a'},
    {kind:'building',id:'building-b',label:'Science / Lab',parent_id:'campus-b',parent_label:'Science',institute_id:'institute-a'},
  ];
  await mount(); await click('[aria-label="View details for Emily Thompson"]');
  await changeControl('.memberAccessForm [aria-label="Location access"]','selected');
  assert.equal(document.querySelector('[aria-label="Library / Main"]'),null);
  assert.equal(document.querySelector('[aria-label="Science / Lab"]'),null);
  await click('[aria-label="Library"]');
  assert.equal(document.querySelector('[aria-label="Science / Lab"]'),null);
  await click('[aria-label="Library / Main"]');
  await click('[aria-label="Library"]');
  await click('[aria-label="Science"]');
  assert.equal(document.querySelector('[aria-label="Library / Main"]'),null);
  await click('[aria-label="Science / Lab"]');
  await click('.saveMemberButton');
  assert.deepEqual(fixture.accessCalls[0].locations,[{kind:'building',id:'building-b'}]);
});

test('restricted group managers can navigate a parent without granting the whole area', async () => {
  fixture.canGrantAll=false;
  fixture.locationOptions=[{kind:'building',id:'building-a',label:'Library / Main',parent_id:'campus-a',parent_label:'Library',institute_id:'institute-a'}];
  await mount(); await click('.manageGroupsButton'); await click('.definitionAddButton');
  await changeControl('[aria-label="Group name"]','Restricted team');
  await click('[aria-label="Library"]');
  assert.equal(document.querySelector('[aria-label="All buildings in Library"]'),null);
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(fixture.groupSaveCalls.length,0,'the parent filter alone grants no locations');
  await click('[aria-label="Library / Main"]');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.deepEqual(fixture.groupSaveCalls[0].locations,[{kind:'building',id:'building-a'}]);
  assert.match(document.querySelector('.saveConfirmation[role="status"]').textContent,/Group saved successfully/);
  fixture.groupError=new Error('Scope changed. Reload and try again.');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(document.querySelector('.saveConfirmation'),null);
  assert.match(document.querySelector('[role="alert"]').textContent,/Scope changed/);
});

test('role save confirmation waits for a completed write and errors clear success', async () => {
  let release;
  fixture.roleDefinitionGate=new Promise(resolve=>{release=resolve;});
  await mount(); await click('.manageRolesButton'); await click('.definitionAddButton');
  await changeControl('[aria-label="Custom role name"]','New role');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(document.querySelector('.saveConfirmation'),null);
  await act(async()=>release());
  assert.match(document.querySelector('.saveConfirmation[role="status"]').textContent,/Role saved successfully/);
  fixture.roleDefinitionError=new Error('Role changed. Reload and try again.');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(document.querySelector('.saveConfirmation'),null);
  assert.match(document.querySelector('[role="alert"]').textContent,/Role changed/);
});


test('role and group managers dismiss on the backdrop while inside clicks keep them open', async () => {
  await mount(); await click('.manageRolesButton');
  await backdropGesture('.rolesModal',{down:[110,110]});
  assert.ok(document.querySelector('.rolesModal'));
  await backdropGesture('.rolesModal');
  assert.equal(document.querySelector('.rolesModal'),null);
  await click('.manageGroupsButton');
  await backdropGesture('.rolesModal',{down:[110,110]});
  assert.ok(document.querySelector('.rolesModal'));
  await backdropGesture('.rolesModal',{down:[200,200],up:[20,20]});
  assert.ok(document.querySelector('.rolesModal'),'dragging from inside must not dismiss');
  await backdropGesture('.rolesModal');
  assert.equal(document.querySelector('.rolesModal'),null);
});


for(const actor of ['checkit_admin','admin','field_operator']) test(`System Admin profiles and their exclusive groups are hidden for ${actor}`,async()=>{
  fixture.currentUserRole=actor;
  fixture.grants=[{id:'owner',access_mode:'all',locations:[],groups:['System only']}];
  await mount();
  assert.equal(document.querySelector('[aria-label="View details for Team Owner"]'),null);
  assert.match(document.querySelector('.directoryHeading .countPill').textContent,/2 members/);
  assert.equal(document.querySelector('[aria-label="Filter by group"]').textContent.includes('System only'),false);
  await changeControl('[aria-label="Search members by name or email"]','owner@example.test');
  assert.equal(document.querySelectorAll('.memberCard').length,0);
});

const managerConfig={
  role:{open:'.manageRolesButton',select:'[aria-label="Custom role to edit"]',id:viewerRoleId,name:'[aria-label="Custom role name"]',close:'[aria-label="Close custom roles"]',error:'roleDefinitionError',gate:'roleDefinitionGate',calls:'roleDefinitionCalls'},
  group:{open:'.manageGroupsButton',select:'[aria-label="Group to edit"]',id:'group-0',name:'[aria-label="Group name"]',close:'[aria-label="Close manage groups"]',error:'groupError',gate:'groupSaveGate',calls:'groupSaveCalls'},
};
const confirmationButton=label=>[...document.querySelectorAll('.unsavedModal button')].find(button=>button.textContent===label);
const chooseConfirmation=async label=>{const button=confirmationButton(label);assert.ok(button);await act(async()=>button.click());};
const cancelDialog=async selector=>act(async()=>document.querySelector(selector).dispatchEvent(new dom.window.Event('cancel',{bubbles:true,cancelable:true})));

for(const kind of ['role','group']){
 test(`${kind} manager asks before X, Escape or backdrop discards changed drafts`,async()=>{
  const config=managerConfig[kind];
  await mount();await click(config.open);await changeControl(config.select,config.id);
  await click(config.close);
  assert.equal(document.querySelector('.rolesModal'),null,'unchanged definitions close directly');
  await click(config.open);await changeControl(config.select,config.id);
  await changeControl(config.name,'Unsaved name');
  await click(config.close);
  assert.ok(document.querySelector('.unsavedModal[open]'));
  await chooseConfirmation('Keep editing');
  assert.equal(document.querySelector(config.name).value,'Unsaved name');
  await cancelDialog('.rolesModal');
  assert.ok(document.querySelector('.unsavedModal'));
  await cancelDialog('.unsavedModal');
  assert.equal(document.querySelector('.unsavedModal'),null,'Escape on confirmation keeps editing');
  assert.ok(document.querySelector('.rolesModal'));
  await backdropGesture('.rolesModal');
  assert.ok(document.querySelector('.unsavedModal'));
  await chooseConfirmation('Discard and exit');
  assert.equal(document.querySelector('.rolesModal'),null);
  assert.equal(fixture[config.calls].length,0);
 });
 test(`${kind} Save and exit retains failures and closes only after a confirmed save`,async()=>{
  const config=managerConfig[kind];
  await mount();await click(config.open);await changeControl(config.select,config.id);
  await changeControl(config.name,'Changed definition');
  await click(config.close);
  fixture[config.error]=new Error('This definition changed. Reload and try again.');
  await chooseConfirmation('Save and exit');
  assert.ok(document.querySelector('.rolesModal'));
  assert.match(document.querySelector('.unsavedModal [role="alert"]').textContent,/definition changed/);
  assert.equal(document.querySelector(config.name).value,'Changed definition');
  fixture[config.error]=null;
  await chooseConfirmation('Save and exit');
  assert.equal(document.querySelector('.rolesModal'),null);
  assert.equal(fixture[config.calls].length,2);
  await click(config.open);await changeControl(config.select,config.id);
  assert.equal(document.querySelector(config.name).value,'Changed definition');
  await click(config.close);
  assert.equal(document.querySelector('.unsavedModal'),null,'saved fields do not trigger another prompt');
 });
 test(`${kind} save-and-exit cannot be discarded or dismissed while writing`,async()=>{
  const config=managerConfig[kind];let release;
  fixture[config.gate]=new Promise(resolve=>{release=resolve;});
  try{
   await mount();await click(config.open);await changeControl(config.select,config.id);
   await changeControl(config.name,'Pending definition');await click(config.close);
   await chooseConfirmation('Save and exit');
   assert.ok([...document.querySelectorAll('.unsavedModal button')].every(button=>button.disabled));
   await cancelDialog('.unsavedModal');
   assert.ok(document.querySelector('.unsavedModal'));
   await act(async()=>release());
   assert.equal(document.querySelector('.rolesModal'),null);
   assert.equal(fixture[config.calls].length,1);
  }finally{release();}
 });
}

test('permission edits and location edits trigger unsaved protection, while reverted edits are clean',async()=>{
 await mount();await click('.manageRolesButton');await changeControl('[aria-label="Custom role to edit"]',viewerRoleId);
 await click('[aria-label="Manage locations"]');await click('[aria-label="Close custom roles"]');
 assert.ok(document.querySelector('.unsavedModal'));
 await chooseConfirmation('Keep editing');
 await click('[aria-label="Manage locations"]');await click('[aria-label="Close custom roles"]');
 assert.equal(document.querySelector('.rolesModal'),null);
 await click('.manageGroupsButton');await changeControl('[aria-label="Group to edit"]','group-0');
 await changeControl('[aria-label="Group location access"]','all');
 await click('[aria-label="Close manage groups"]');
 assert.ok(document.querySelector('.unsavedModal'));
});

test('a new definition is protected after edits and invalid drafts remain open on Save and exit',async()=>{
 await mount();await click('.manageGroupsButton');await click('.definitionAddButton');
 await changeControl('[aria-label="Group name"]','New group');
 await click('[aria-label="Close manage groups"]');
 await chooseConfirmation('Save and exit');
 assert.match(document.querySelector('.unsavedModal [role="alert"]').textContent,/Choose at least one location/);
 assert.equal(fixture.groupSaveCalls.length,0);
});


test('a group-only delegate can manage scoped groups and membership without role authority',async()=>{
 fixture.currentUserRole='field_operator';fixture.members[0].role='field_operator';
 fixture.actorPermissions=['analytics.read','team.groups.manage'];fixture.canGrantAll=false;
 fixture.grants=[{id:'member',access_mode:'selected',locations:[{kind:'building',id:'building-a'}],groups:[]}];
 await mount();
 assert.ok(document.querySelector('.manageGroupsButton'));
 assert.equal(document.querySelector('.manageRolesButton'),null);
 assert.equal(document.querySelector('[aria-label="Invite members"]'),null);
 await click('[aria-label="View details for Emily Thompson"]');
 assert.equal(document.querySelector('#team-member-role'),null);
 assert.equal(document.querySelector('[aria-label="Location access"]'),null);
 assert.equal(document.querySelector('.removeFromProfileButton'),null);
 await click('[aria-label="Group Library"]');await click('.saveMemberButton');
 assert.deepEqual(fixture.groupCalls,[{id:'member',groups:['Library']}]);
 assert.equal(fixture.roleCalls.length,0);assert.equal(fixture.accessCalls.length,0);
 assert.match(document.querySelector('.roleFeedback').textContent,/Changes saved/);
});

test('Manage groups permission stays separate from role assignment and cannot affect stronger members',async()=>{
 fixture.currentUserRole='field_operator';fixture.members[0].role='field_operator';
 fixture.actorPermissions=['analytics.read','team.groups.manage'];
 fixture.roleAssignments=[{id:'member',custom_role_id:operatorRoleId}];
 await mount();await click('[aria-label="View details for Emily Thompson"]');
 assert.equal(document.querySelector('.memberAccessForm'),null);
 assert.equal(document.querySelector('.saveMemberButton'),null);
 await click('[aria-label="Close member details"]');
 await click('[aria-label="View details for Team Owner"]');
 assert.equal(document.querySelector('.memberAccessForm'),null);
});

test('role delegates without Manage groups cannot edit group definitions or membership',async()=>{
 fixture.currentUserRole='field_operator';fixture.members[0].role='field_operator';
 fixture.actorPermissions=['analytics.read','team.roles.assign','team.roles.manage'];
 await mount();
 assert.equal(document.querySelector('.manageGroupsButton'),null);
 await click('[aria-label="View details for Emily Thompson"]');
 assert.ok(document.querySelector('#team-member-role'));
 assert.equal(document.querySelector('.memberAccessForm'),null);
});

test('Manage groups is an explicit role checkbox and Select all includes it only when grantable',async()=>{
 await mount();await click('.manageRolesButton');await click('.definitionAddButton');
 assert.equal(document.querySelector('[aria-label="Manage groups"]').checked,false);
 await changeControl('[aria-label="Custom role name"]','Group Supervisor');
 await click('[aria-label="Manage groups"]');
 await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 assert.deepEqual(fixture.roleDefinitionCalls[0].permissions,['analytics.read','team.groups.manage']);
});

test('unconfigured and unavailable groups use distinct actionable labels',async()=>{
 fixture.groupCatalog=[{id:'facilities',name:'Facilities',institute_id:'institute-a',scope_configured:false,access_mode:'selected',locations:[],editable:true}];
 fixture.grants=[{id:'member',access_mode:'selected',locations:[],groups:['Missing group']}];
 await mount();await click('[aria-label="View details for Emily Thompson"]');
 assert.match(document.querySelector('.inviteGroupField').textContent,/Facilities — locations not set/);
 assert.match(document.querySelector('.inviteGroupField').textContent,/Missing group — group unavailable/);
 assert.equal(document.querySelector('[aria-label="Group Facilities"]').disabled,true);
 assert.match(document.querySelector('.inviteGroupField').textContent,/Set locations in Manage groups/);
});

test('returning to idle Teams preserves the catalog until the page is reopened',async()=>{
 fixture.groupCatalog=[{id:'facilities',name:'Facilities',institute_id:'institute-a',scope_configured:false,access_mode:'selected',locations:[],editable:true}];
 await mount();
 fixture.groupCatalog=[{...fixture.groupCatalog[0],scope_configured:true,access_mode:'all'}];
 await act(async()=>window.dispatchEvent(new window.Event('focus')));
 await click('[aria-label="Invite members"]');
 assert.equal(document.querySelector('[aria-label="Group Facilities"]').disabled,true);
 await act(async()=>root.unmount());
 await mount();
 await click('[aria-label="Invite members"]');
 assert.equal(document.querySelector('[aria-label="Group Facilities"]').disabled,false);
 assert.equal(document.querySelector('.inviteGroupField').textContent.includes('locations not set'),false);
});


test('canceling removal restores the existing profile and its unsaved access panel',async()=>{
 await mount();await click('[aria-label="View details for Emily Thompson"]');
 const profile=document.querySelector('.memberDetailsDialog');
 await click('.scopeEditor summary');
 await changeControl('#team-member-role',customOperator);
 await click('.removeFromProfileButton');
 assert.equal(document.querySelector('.memberDetailsDialog'),profile);
 await click('.removalDialog .cancelButton');
 assert.equal(document.querySelector('.removalDialog'),null);
 assert.equal(document.querySelector('.memberDetailsDialog'),profile);
 assert.equal(document.querySelector('.scopeEditor').open,true);
 assert.equal(document.querySelector('#team-member-role').value,customOperator);
 assert.equal(fixture.removeCalls.length,0);
});


test('one Manage roles checkbox grants assignment and definition editing together',async()=>{
 await mount();await click('.manageRolesButton');await click('.definitionAddButton');
 assert.equal(document.querySelector('[aria-label="Assign roles"]'),null);
 assert.equal(document.querySelector('[aria-label="Manage role definitions"]'),null);
 await changeControl('[aria-label="Custom role name"]','Role Supervisor');
 await click('[aria-label="Manage roles"]');
 await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 assert.deepEqual(fixture.roleDefinitionCalls[0].permissions,['analytics.read','team.roles.assign','team.roles.manage']);
 await click('[aria-label="Manage roles"]');
 await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 assert.deepEqual(fixture.roleDefinitionCalls[1].permissions,['analytics.read']);
});

test('legacy multi-group access stays intact until a replacement group is explicitly selected', async () => {
  fixture.grants = [{id:'member',access_mode:'selected',locations:[{kind:'campus',id:'campus-a'}],groups:['Library','Facilities']}];
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(TeamPage)));
  await until(() => document.querySelectorAll('.memberGroup').length === 3);
  await click('[aria-label="View details for Emily Thompson"]');
  assert.deepEqual([...document.querySelectorAll('[aria-label="Assigned groups"] li')].map(item=>item.textContent),['Facilities','Library']);
  await selectRole(customOperator);
  await click('.saveMemberButton');
  assert.equal(fixture.accessCalls.length,0);
  assert.deepEqual(fixture.grants[0].groups,['Library','Facilities']);
  await changeControl('[aria-label="Member groups"]','Library');
  await click('.saveMemberButton');
  assert.deepEqual(fixture.accessCalls[0].groups,['Library']);
  assert.equal(document.querySelector('[aria-label="Group Facilities"]').checked,false);
});

test('Invite users is a separate reusable permission in the role editor',async()=>{
  await mount();await click('.manageRolesButton');await click('.definitionAddButton');
  await changeControl('[aria-label="Custom role name"]','Invitations Coordinator');
  await click('[aria-label="Invite users"]');
  await act(async()=>document.querySelector('.customRoleForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
  assert.deepEqual(fixture.roleDefinitionCalls[0].permissions,['analytics.read','team.users.invite']);
});
test('a delegate can invite weaker custom roles without gaining role or group controls',async()=>{
  fixture.currentUserRole='field_operator';fixture.members[0].role='field_operator';
  fixture.actorPermissions=['analytics.read','team.users.invite'];fixture.canGrantAll=false;
  await mount();await click('[aria-label="Invite members"]');
  assert.equal(document.querySelector('.manageRolesButton'),null);
  assert.equal(document.querySelector('.manageGroupsButton'),null);
  assert.equal(document.querySelector('.inviteModal .accessFields'),null);
  assert.deepEqual([...document.querySelector('#team-invite-role').options].map(option=>option.value),[customViewer]);
  await enterInviteEmail('delegated@example.test');await submitInvite();
  assert.deepEqual(fixture.inviteCalls,[{email:'delegated@example.test',role:'field_operator',custom_role_id:viewerRoleId,assigned_institute:'institute-a'}]);
});
for(const role of ['checkit_admin','admin','field_operator']) test(`Teams cannot send or resend without Invite users: ${role}`,async()=>{
  fixture.currentUserRole=role;fixture.members[0].role=role;
  fixture.actorPermissions=['analytics.read','team.roles.assign','team.roles.manage','team.groups.manage'];
  fixture.members[1].invitation_pending=true;
  await mount();assert.equal(document.querySelector('[aria-label="Invite members"]'),null);
  await click('[aria-label="View details for Emily Thompson"]');
  assert.equal([...document.querySelectorAll('button')].some(button=>button.textContent==='Resend invite'),false);
  assert.equal(fixture.inviteCalls.length,0);
});
test('an outdated permissions workspace cannot enable invitations',async()=>{
  fixture.inviteVersion=0;await mount();
  assert.equal(document.querySelector('[aria-label="Invite members"]'),null);
});
