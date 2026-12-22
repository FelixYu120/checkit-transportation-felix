import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test/team', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const state = globalThis.__portalVerificationTest = {};
function reset() { Object.assign(state, { calls: [], gate: null, mfaGate: null, listener: null, navigations: [], suspended: false, archived: false, ready: true, role: 'admin' }); }
reset();
state.client = {
  auth: {
    getUser: async () => { state.calls.push('identity'); if (state.gate) await state.gate; return { data: { user: { id: 'current' } } }; },
    onAuthStateChange: listener => { state.listener = listener; return { data: { subscription: { unsubscribe() {} } } }; },
  },
  from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { role: state.role, assigned_institute: 'a' } }) }),
  rpc: async name => { state.calls.push(name); return { data: name === 'portal_member_access_status' ? { suspended: state.suspended } : name === 'portal_organization_access_status' ? { archived: state.archived } : state.ready }; },
};
const source = await readFile(new URL('../App.jsx', import.meta.url), 'utf8');
const component = source.slice(source.indexOf('function AnalyticsAccessRoute('), source.indexOf('function CheckItAdminRoute('));
const reactUrl = import.meta.resolve('react');
const moduleSource = `import React,{useState,useEffect} from ${JSON.stringify(reactUrl)};
import {hasPortalAccess} from ${JSON.stringify(new URL('./portalAccess.js', import.meta.url).href)};
const state=globalThis.__portalVerificationTest;
const supabase=state.client;
const PortalProfileContext=React.createContext(null);
const Navigate=({to})=>React.createElement('div',{'data-redirect':to});
const leavePortal=()=>state.navigations.push('login');
const redirectToLanding=()=>state.navigations.push('landing');
const readMfaStatus=async()=>{state.calls.push('mfa');if(state.mfaGate)await state.mfaGate;return {user_id:'current',ready:true,required:false,verified:false};};
const needsMfa=status=>status.required&&!status.verified;
${component}
export default AnalyticsAccessRoute;`;
const transformed = await transformWithEsbuild(moduleSource, 'PortalVerification.jsx', { loader: 'jsx', jsx: 'transform' });
const { default: Access } = await import(`data:text/javascript;base64,${Buffer.from(transformed.code).toString('base64')}`);
const { createRoot } = await import('react-dom/client');
let root;
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; reset(); });
after(() => dom.window.close());
async function mount() {
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(Access, { isLoggedIn: true }, React.createElement('div', { 'data-portal': true }, 'Portal'))));
}
test('readiness runs alongside MFA and content waits for both verifications', async () => {
  let release;
  state.mfaGate = new Promise(resolve => { release = resolve; });
  try {
    await mount();
    assert.ok(state.calls.includes('portal_account_ready'));
    assert.equal(document.querySelector('[data-portal]'), null);
    await act(async () => release());
    assert.ok(document.querySelector('[data-portal]'));
  } finally { release(); }
});
test('a background verification still revokes access after the profile changes', async () => {
  await mount();
  assert.ok(document.querySelector('[data-portal]'));
  state.role = 'removed';
  await act(async () => window.dispatchEvent(new window.Event('focus')));
  assert.equal(document.querySelector('[data-portal]'), null);
  assert.deepEqual(state.navigations, ['login']);
});

test('archived organization sessions leave the portal instead of entering onboarding', async () => {
  state.ready = false; state.archived = true;
  await mount();
  assert.equal(document.querySelector('[data-portal]'), null);
  assert.equal(document.querySelector('[data-redirect]'), null);
  assert.deepEqual(state.navigations, ['login']);
});

test('suspended sessions leave the portal before MFA or onboarding, including System Admins', async () => {
  state.ready=false;state.suspended=true;state.role='checkit_admin';
  await mount();assert.equal(document.querySelector('[data-portal]'),null);assert.equal(document.querySelector('[data-redirect]'),null);assert.deepEqual(state.navigations,['login']);
});
