import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { createServer } from 'vite';

test('Vite development startup initializes React before declaring lazy pages', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'checkit-startup-'));
  const server = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    cacheDir,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null, preTransformRequests: false },
    optimizeDeps: { noDiscovery: true, include: ['react', 'react/jsx-dev-runtime'] },
  });
  try {
    const { code } = await server.transformRequest('/src/App.jsx');
    // Vite rewrites React's CommonJS named imports into const declarations.
    // Execute these real declarations in their served order, along with every
    // lazy page initializer. ES-module-only component fixtures miss this path.
    const lines = code.split('\n');
    const reactLine = lines.find(line => /const lazy = __vite__cjsImport\w+/.test(line));
    assert.ok(reactLine, 'exercise Vite CommonJS import interop');
    const binding = reactLine.match(/const lazy = (__vite__cjsImport\w+)/)[1];
    const initializers = lines.filter(line => line === reactLine || /^const \w+ = lazy\(/.test(line))
      .map(line => line.replace(/^import [^;]+;/, ''));
    assert.ok(initializers.some(line => line.includes('const MfaPage = lazy(')));
    assert.doesNotThrow(() => runInNewContext(initializers.join('\n'), { [binding]: React }));
  } finally {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
