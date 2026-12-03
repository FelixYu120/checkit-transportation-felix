import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const dom = new JSDOM('<!doctype html><body/>', { url: 'https://example.test/login' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const fixture = globalThis.__signInEntryTest = {};
function reset() {
    Object.assign(fixture, { status: { user_id: 'owner', ready: true, required: true, enrolled: true, verified: false },
        session: { user: { id: 'owner' } }, calls: [], gate: null, failure: null, keepSession: false, updates: [] });
}
reset();
fixture.update = value => fixture.updates.push(value);
fixture.client = {
    rpc: async name => { assert.equal(name, 'mfa_access_status'); if (fixture.failure) throw fixture.failure; return { data: fixture.status }; },
    auth: {
        signOut: async options => {
            fixture.calls.push(options);
            if (fixture.gate) await fixture.gate;
            if (!fixture.keepSession) fixture.session = null;
            return { error: null };
        },
        getSession: async () => ({ data: { session: fixture.session } }),
    },
};
const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const reactUrl = import.meta.resolve('react');
const source = await transformWithEsbuild(await readFile(new URL('./SignInPage.jsx', import.meta.url), 'utf8'), 'SignInPage.jsx', { loader: 'jsx', jsx: 'transform' });
const code = source.code.replace(/(^import\s+([\s\S]*?)\s+from\s*)(["'])([^"']+)\3/gm, (_match, prefix, _clause, _quote, path) => {
    let target;
    if (path === 'react') target = reactUrl;
    else if (path === 'react-router-dom') target = import.meta.resolve(path);
    else if (path === './Login.jsx') target = moduleUrl(`import React from ${JSON.stringify(reactUrl)}; export default function Login(){return React.createElement('form',{'aria-label':'Sign in form'},'Email and password');}`);
    else if (path.includes('SupabaseClients')) target = moduleUrl('export default globalThis.__signInEntryTest.client;');
    else if (path.includes('AdminRouteUtils')) target = moduleUrl("export const DEFAULT_ADMIN_ROUTE='/dashboard/ucsd';");
    else if (path === './mfa.js' || path === './signOut.js') target = new URL(path, import.meta.url).href;
    else if (path === './portalExit.js') target = moduleUrl("export const clearPortalCache=()=>globalThis.__signInEntryTest.calls.push('clear-cache');");
    else if (path.endsWith('.css')) target = moduleUrl('export default new Proxy({},{get:(_,key)=>String(key)});');
    else throw new Error(path);
    return prefix + JSON.stringify(target);
});
const { default: SignInPage } = await import(moduleUrl(code));
const { createRoot } = await import('react-dom/client');
let root;
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; reset(); });
after(() => dom.window.close());
async function render(isLoggedIn) {
    await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ['/login'] },
        React.createElement(Routes, null,
            React.createElement(Route, { path: '/login', element: React.createElement(SignInPage, { isLoggedIn, setIsLoggedIn: fixture.update }) }),
            React.createElement(Route, { path: '/dashboard/ucsd', element: React.createElement('div', { 'data-portal': true }, 'Portal') })))));
}

async function mount(isLoggedIn = true) {
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root'));
    await render(isLoggedIn);
}

test('reopening sign in clears an abandoned authenticator session and shows credentials', async () => {
    await mount();
    assert.deepEqual(fixture.calls, [{ scope: 'local' }, 'clear-cache']);
    assert.deepEqual(fixture.updates, [false]);
    assert.ok(document.querySelector('form'));
    assert.equal(document.querySelector('[data-portal]'), null);
});
test('credentials stay hidden until local session removal is confirmed', async () => {
    let release;
    fixture.gate = new Promise(resolve => { release = resolve; });
    try {
        await mount();
        assert.equal(document.querySelector('form'), null);
        assert.ok(document.querySelector('[role="status"]'));
        await act(async () => release());
        assert.ok(document.querySelector('form'));
    } finally { release(); }
});
test('a fully authenticated session still opens the portal', async () => {
    fixture.status.verified = true;
    await mount();
    assert.ok(document.querySelector('[data-portal]'));
    assert.deepEqual(fixture.calls, []);
});
test('an account without an authenticator retains its completed sign in', async () => {
    fixture.status.required = false;
    fixture.status.enrolled = false;
    await mount();
    assert.ok(document.querySelector('[data-portal]'));
    assert.deepEqual(fixture.calls, []);
});
test('a signed-out visitor can enter credentials immediately', async () => {
    await mount(false);
    assert.ok(document.querySelector('form'));
    assert.deepEqual(fixture.calls, []);
});
test('an abandoned email setup session also restarts from credentials', async () => {
    fixture.status.ready = false;
    await mount();
    assert.ok(document.querySelector('form'));
    assert.deepEqual(fixture.calls[0], { scope: 'local' });
});
test('unconfirmed session cleanup stays closed and allows retry', async () => {
    fixture.keepSession = true;
    await mount();
    assert.equal(document.querySelector('form'), null);
    assert.ok(document.querySelector('[role="alert"]'));
    fixture.keepSession = false;
    await act(async () => document.querySelector('button').click());
    assert.ok(document.querySelector('form'));
});
test('a failed status lookup does not open the portal or guess session authority', async () => {
    fixture.failure = new Error('Unavailable');
    await mount();
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(document.querySelector('[data-portal]'), null);
    assert.deepEqual(fixture.calls, []);
    fixture.failure = null;
    await act(async () => document.querySelector('button').click());
    assert.ok(document.querySelector('form'));
});

test('a fresh credential submission proceeds without being cleared as an abandoned session', async () => {
    await mount(false);
    await render(true);
    assert.ok(document.querySelector('form'));
    assert.deepEqual(fixture.calls, []);
    assert.deepEqual(fixture.updates, []);
});
test('signing in after a restart does not repeat the old-session cleanup', async () => {
    await mount();
    await render(false);
    await render(true);
    assert.ok(document.querySelector('form'));
    assert.deepEqual(fixture.calls, [{ scope: 'local' }, 'clear-cache']);
});

test('the Auth signed-out event can arrive before the cleanup promise completes', async () => {
    let release;
    fixture.gate = new Promise(resolve => { release = resolve; });
    try {
        await mount();
        await render(false);
        await render(true);
        assert.deepEqual(fixture.calls, [{ scope: 'local' }]);
        await act(async () => release());
        assert.equal(fixture.calls.filter(call => call?.scope === 'local').length, 1);
    } finally { release(); }
});
