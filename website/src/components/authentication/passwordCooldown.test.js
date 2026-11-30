import test from 'node:test';
import assert from 'node:assert/strict';
import { passwordCooldownUntil, formatPasswordCooldown } from './passwordCooldown.js';

test('only a bounded server cooldown response creates a countdown', () => {
  assert.equal(passwordCooldownUntil({ message: 'Too many failed sign-in attempts. Try again in 900 seconds.' }, 1000), 901000);
  for (const message of ['Invalid login credentials', 'Connection lost', '',
    'Too many failed sign-in attempts. Try again in 901 seconds.',
    'Too many failed sign-in attempts. Try again in 0 seconds.',
    'Too many failed sign-in attempts. Try again in -1 seconds.']) {
    assert.equal(passwordCooldownUntil({ message }, 1000), 0);
  }
  assert.equal(passwordCooldownUntil(null, 1000), 0);
});

test('the retry timer shows minutes and seconds', () => {
  assert.equal(formatPasswordCooldown(900), '15:00');
  assert.equal(formatPasswordCooldown(61), '1:01');
  assert.equal(formatPasswordCooldown(1), '0:01');
});
