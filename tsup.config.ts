import { defineConfig } from 'tsup';

export default defineConfig([
  // Client bundle — "use client" banner, React components + hooks only
  {
    entry: { client: 'src/client.ts' },
    format: ['esm', 'cjs'],
    dts: { tsconfig: 'tsconfig.lib.json' },
    tsconfig: 'tsconfig.lib.json',
    splitting: false,
    sourcemap: true,
    clean: true,
    external: [
      'react',
      'react-dom',
      'next',
      'next/server',
      '@supabase/supabase-js',
      '@supabase/ssr',
    ],
    esbuildOptions(options) {
      options.banner = {
        js: '"use client";',
      };
    },
  },
  // Server bundle — no "use client" banner, API handlers + tools + analytics
  {
    entry: { server: 'src/server.ts' },
    format: ['esm', 'cjs'],
    dts: { tsconfig: 'tsconfig.lib.json' },
    tsconfig: 'tsconfig.lib.json',
    splitting: false,
    sourcemap: true,
    clean: false, // Don't wipe out the client build
    external: [
      'react',
      'react-dom',
      'next',
      'next/server',
      '@supabase/supabase-js',
      '@supabase/ssr',
      '@google/genai',
    ],
  },
  // Backtest bundle — pure walk-forward harness (math + metrics only, no I/O)
  // Consumed by scripts/run-backtest.mjs and scripts/backtest-selftest.mjs
  {
    entry: { backtest: 'src/lib/backtest/index.ts' },
    format: ['esm', 'cjs'],
    dts: { tsconfig: 'tsconfig.lib.json' },
    tsconfig: 'tsconfig.lib.json',
    splitting: false,
    sourcemap: true,
    clean: false,
  },
  // Player projections — pure walk-forward engines (pitcher v1)
  {
    entry: { projections: 'src/lib/projections/index.ts' },
    format: ['esm', 'cjs'],
    dts: { tsconfig: 'tsconfig.lib.json' },
    tsconfig: 'tsconfig.lib.json',
    splitting: false,
    sourcemap: true,
    clean: false,
  },
  // Math core — zero-dependency statistical library, exposed for unit tests
  // (scripts/tests/) and standalone consumers
  {
    entry: { math: 'src/lib/math/index.ts' },
    format: ['esm', 'cjs'],
    dts: { tsconfig: 'tsconfig.lib.json' },
    tsconfig: 'tsconfig.lib.json',
    splitting: false,
    sourcemap: true,
    clean: false,
  },
]);
