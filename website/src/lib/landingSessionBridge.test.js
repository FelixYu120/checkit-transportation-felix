import test from 'node:test';
import assert from 'node:assert/strict';
import { landingOrigins, readLandingProfile, startLandingSessionBridge } from './landingSessionBridge.js';

function fixture() {
  const state = {
    user: { id: 'owner', email: 'private@example.com', access_token: 'never-share' },
    profile: { id: 'owner', full_name: 'Jordan Smith', role: 'admin', assigned_institute: 'ucsd' },
    status: { user_id: 'owner', ready: true, required: true, verified: true, enrolled: true },
    ready: true, failure: false, calls: 0,
  };
  const client = {
    auth: { getUser: async () => { state.calls++; return { data: { user: state.user } }; },
      onAuthStateChange: callback => { state.authChanged = callback; return { data: { subscription: { unsubscribe: () => { state.unsubscribed = true; } } } }; } },
    from: table => {
      assert.equal(table, 'profile');
      return { select: () => ({ eq: (_key, id) => {
        assert.equal(id, state.user.id);
        return { maybeSingle: async () => ({ data: state.profile, error: state.failure }) };
      } }) };
    },
    rpc: async name => ({ data: name === 'mfa_access_status' ? state.status : state.ready }),
  };
  return { state, client };
}

test('only completed authorized sessions expose a minimal display profile', async () => {
  const { state, client } = fixture();
  assert.deepEqual(await readLandingProfile(client), { name: 'Jordan Smith', initials: 'JS', avatarUrl: '' });
  state.status.verified = false;
  assert.equal(await readLandingProfile(client), null);
  state.status.required = false;
  assert.ok(await readLandingProfile(client));
  state.status.ready = false;
  assert.equal(await readLandingProfile(client), null);
  state.status.ready = true;
  state.ready = false;
  assert.equal(await readLandingProfile(client), null);
  state.ready = true;
  state.profile.assigned_institute = null;
  assert.equal(await readLandingProfile(client), null);
  state.profile.role = 'checkit_admin';
  assert.ok(await readLandingProfile(client));
  state.status.user_id = 'different-account';
  assert.equal(await readLandingProfile(client), null);
  state.status.user_id = 'owner';
  state.profile.id = 'different-account';
  assert.equal(await readLandingProfile(client), null);
  state.profile.id = 'owner';
  state.failure = true;
  assert.equal(await readLandingProfile(client), null);
  state.user = null;
  assert.equal(await readLandingProfile(client), null);
  assert.equal(await readLandingProfile(null), null);
});

test('trusted landing origins are exact and local origins require development configuration', () => {
  assert.deepEqual([...landingOrigins()], ['https://checkit.dev', 'https://www.checkit.dev']);
  assert.ok(landingOrigins('https://preview.example/').has('https://preview.example'));
  assert.equal(landingOrigins('http://localhost:5173').has('http://localhost:5173'), false);
  assert.ok(landingOrigins('http://localhost:5173', true).has('http://localhost:5173'));
  assert.equal(landingOrigins('http://evil.example', true).has('http://evil.example'), false);
});

function frameHost(referrer = 'https://www.checkit.dev/login') {
  const listeners = new Map();
  const sent = [];
  const host = {
    document: { referrer },
    parent: { postMessage: (message, origin) => sent.push({ message, origin }) },
    setTimeout: callback => callback(),
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: name => listeners.delete(name),
  };
  return { host, sent, listeners };
}

test('bridge rejects untrusted parents/senders and never signs out an incomplete session', async () => {
  const { client, state } = fixture();
  const untrusted = frameHost('https://www.checkit.dev.evil.example/');
  startLandingSessionBridge(client, { origins: landingOrigins(), host: untrusted.host });
  assert.equal(untrusted.listeners.size, 0);
  assert.equal(state.calls, 0);
  const { host, listeners, sent } = frameHost();
  const dispose = startLandingSessionBridge(client, { origins: landingOrigins(), host });
  assert.deepEqual(sent[0], { message: { type: 'checkit:session-ready' }, origin: 'https://www.checkit.dev' });
  const request = { source: host.parent, origin: 'https://www.checkit.dev', data: { type: 'checkit:session-request', requestId: 'one' } };
  await listeners.get('message')({ ...request, origin: 'https://evil.example' });
  await listeners.get('message')({ ...request, source: {} });
  assert.equal(state.calls, 0);
  await listeners.get('message')(request);
  assert.deepEqual(sent.at(-1).message, { type: 'checkit:session-status', requestId: 'one', profile: { name: 'Jordan Smith', initials: 'JS', avatarUrl: '' } });
  state.status.verified = false;
  await listeners.get('message')(request);
  assert.equal(sent.at(-1).message.profile, null);
  dispose();
  assert.equal(listeners.size, 0);
  assert.equal(state.unsubscribed, true);
});

test('sign-out invalidates an in-flight status response', async () => {
  const { client, state } = fixture();
  const { host, sent, listeners } = frameHost();
  const dispose = startLandingSessionBridge(client, { origins: landingOrigins(), host });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  client.auth.getUser = async () => { await pending; return { data: { user: state.user } }; };
  const reading = listeners.get('message')({ source: host.parent, origin: 'https://www.checkit.dev', data: { type: 'checkit:session-request', requestId: 'old' } });
  state.authChanged('SIGNED_OUT', null);
  release();
  await reading;
  assert.equal(sent.filter(item => item.message.type === 'checkit:session-status').length, 0);
  dispose();
});
