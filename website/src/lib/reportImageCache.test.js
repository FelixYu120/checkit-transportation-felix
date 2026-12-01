import test from 'node:test';
import assert from 'node:assert/strict';
import { createReportImageCache, purgeLegacyReportImages } from './reportImageCache.js';

test('private report images expire and a render started before logout cannot restore them', () => {
  let time = 100;
  const cache = createReportImageCache({ now: () => time, maxAge: 50 });
  const oldSession = cache.generation();
  cache.write('owner:report:version', 'private-image', oldSession);
  assert.equal(cache.read('owner:report:version'), 'private-image');
  time = 150;
  assert.equal(cache.read('owner:report:version'), '');
  cache.clear();
  assert.equal(cache.write('owner:report:version', 'late-render', oldSession), false);
  assert.equal(cache.read('owner:report:version'), '');
});

test('refreshing report access removes revoked reports and other accounts', () => {
  const cache = createReportImageCache();
  for (const key of ['a:allowed:v', 'a:revoked:v', 'b:private:v']) cache.write(key, key, cache.generation());
  cache.retain('a', ['allowed']);
  assert.equal(cache.read('a:allowed:v'), 'a:allowed:v');
  assert.equal(cache.read('a:revoked:v'), '');
  assert.equal(cache.read('b:private:v'), '');
});

test('legacy persistent images are cleared and storage failures cannot prevent sign-out', async () => {
  let cleared = false, closed = false, deleted = false;
  const transaction = { objectStore: () => ({ clear: () => { cleared = true; } }), oncomplete: null };
  const db = { objectStoreNames: { contains: () => true }, transaction: () => { queueMicrotask(() => transaction.oncomplete()); return transaction; }, close: () => { closed = true; } };
  const factory = { open: () => { const request = { result: db, onsuccess: null }; queueMicrotask(() => request.onsuccess()); return request; }, deleteDatabase: () => { deleted = true; } };
  await purgeLegacyReportImages(factory);
  assert.ok(cleared && closed && deleted);
  await purgeLegacyReportImages({ open: () => { throw new Error('storage blocked'); } });
});
