import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPasswordAttemptConfiguration, configurePasswordAttemptLimit } from '../scripts/configure-password-attempt-limit.mjs';

const uri = 'pg-functions://postgres/public/checkit_password_verification_attempt';

test('an active custom password hook must be reviewed instead of overwritten', () => {
  assert.throws(() => buildPasswordAttemptConfiguration({ hook_password_verification_attempt_enabled: true, hook_password_verification_attempt_uri: 'https://existing.example/hook' }), /Review the existing/);
  assert.deepEqual(buildPasswordAttemptConfiguration({}), { hook_password_verification_attempt_enabled: true, hook_password_verification_attempt_uri: uri });
});

test('dry run reads configuration without changing a project or returning credentials', async () => {
  const calls = [];
  const result = await configurePasswordAttemptLimit({ projectRef: 'test-project', token: 'synthetic-token', request: async (_url, options) => {
    calls.push(options); return { ok: true, json: async () => ({}) };
  } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, undefined);
  assert.equal(result.applied, false);
  assert.equal(JSON.stringify(result).includes('synthetic-token'), false);
});

test('apply changes only the password hook and verifies the saved configuration', async () => {
  const methods = [];
  let config = { disable_signup: true, hook_custom_access_token_enabled: true };
  const result = await configurePasswordAttemptLimit({ projectRef: 'test-project', token: 'synthetic-token', apply: true, request: async (_url, options) => {
    methods.push(options.method || 'GET');
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      assert.deepEqual(Object.keys(patch).sort(), ['hook_password_verification_attempt_enabled', 'hook_password_verification_attempt_uri']);
      config = { ...config, ...patch };
    }
    return { ok: true, json: async () => config };
  } });
  assert.deepEqual(methods, ['GET', 'PATCH', 'GET']);
  assert.equal(result.applied, true);
  assert.equal(config.disable_signup, true);
  assert.equal(config.hook_custom_access_token_enabled, true);
});

test('configuration errors and a failed readback cannot claim activation', async () => {
  await assert.rejects(configurePasswordAttemptLimit({ projectRef: 'test-project', token: 'synthetic-token', request: async () => ({ ok: false, status: 403 }) }), /Teams\/Enterprise/);
  await assert.rejects(configurePasswordAttemptLimit({ projectRef: 'test-project', token: 'synthetic-token', apply: true, request: async () => ({ ok: true, json: async () => ({}) }) }), /verification failed/);
});
