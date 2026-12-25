import { defineConfig, defineWorker } from 'cf/config';

export default defineConfig({
  worker: defineWorker({
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    domains: ['garrote.hu553in.dev'],
    entrypoint: './src/server.ts',
    name: 'garrote-site',
  }),
});
