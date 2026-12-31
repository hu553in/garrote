import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/postcss';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const LICENSE_FILE = 'licenses.txt';
const TAILWIND_LICENSE_FILE = 'tailwind-license.txt';

export default defineConfig({
  css: {
    postcss: {
      plugins: [tailwindcss()],
    },
  },
  environments: {
    client: {
      build: {
        license: { fileName: LICENSE_FILE },
        rolldownOptions: {
          output: {
            postBanner: `/* See /${LICENSE_FILE}, /${TAILWIND_LICENSE_FILE} and /fonts/OFL.txt for third-party licenses. */`,
          },
        },
      },
    },
  },
  plugins: [
    {
      name: 'tailwind-license',
      apply: (_, { isPreview }) => isPreview !== true,
      configResolved({ root, publicDir }) {
        const license = readFileSync(resolve(root, 'node_modules/tailwindcss/LICENSE'), 'utf8');
        if (!license.trim()) throw new Error('Empty Tailwind CSS license');
        writeFileSync(resolve(publicDir, TAILWIND_LICENSE_FILE), license);
      },
    },
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    tanstackStart(),
    viteReact(),
  ],
});
