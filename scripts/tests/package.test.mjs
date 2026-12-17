// Packaging guard: the manifest must stay installable by a host app.
// Regression context: a host on @supabase/ssr 0.8 could not install the
// package at all (ERESOLVE on a stale `^0.1.0` peer), and next/react as hard
// dependencies would have nested a second React inside the host.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

test('every export lists "types" first so TypeScript hosts resolve declarations', () => {
  for (const [entry, conditions] of Object.entries(manifest.exports)) {
    assert.equal(Object.keys(conditions)[0], 'types', `${entry}: "types" must be the first condition`);
  }
});

test('host-provided frameworks are peers, never hard dependencies', () => {
  for (const name of ['react', 'react-dom', 'next', '@supabase/supabase-js', '@supabase/ssr']) {
    assert.ok(!(name in (manifest.dependencies ?? {})), `${name} must not be a hard dependency`);
  }
  assert.ok(!('next' in (manifest.peerDependencies ?? {})), 'the library never imports next/*');
  assert.ok(!('@supabase/ssr' in (manifest.peerDependencies ?? {})), 'the library never imports @supabase/ssr');
});

test('every export target is a built file under dist/', () => {
  for (const [entry, conditions] of Object.entries(manifest.exports)) {
    for (const [condition, target] of Object.entries(conditions)) {
      assert.match(target, /^\.\/dist\//, `${entry}.${condition} -> ${target}`);
    }
  }
});
