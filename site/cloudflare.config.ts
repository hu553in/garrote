import { defineConfig, defineWorker } from 'cf/config';

import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  worker: defineWorker({
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    domains: [new URL(pkg.homepage).hostname],
    entrypoint: './src/server.ts',
    name: pkg.name,
  }),
});
