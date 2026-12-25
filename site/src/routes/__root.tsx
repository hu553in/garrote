import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';

import { SITE_META } from '../content/agent-doc';

import appCss from '../styles/garrote.css?url';

const CANONICAL_URL = `${SITE_META.siteUrl.replace(/\/$/u, '')}/`;
const PAGE_TITLE = 'Garrote — fast process and port killer, written in Blood';
const PAGE_DESCRIPTION =
  'A stupidly fast native process and port killer written in Blood. Graceful --bleed escalation (SIGINT -> SIGTERM -> SIGKILL), safe --tree kill, ancestor guardrails, and --json v1.';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: PAGE_TITLE },
      { name: 'description', content: PAGE_DESCRIPTION },
      { name: 'theme-color', content: '#090909' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: 'Garrote' },
      { property: 'og:url', content: CANONICAL_URL },
      { property: 'og:title', content: PAGE_TITLE },
      { property: 'og:description', content: PAGE_DESCRIPTION },
      { name: 'twitter:card', content: 'summary' },
      { name: 'twitter:title', content: PAGE_TITLE },
      { name: 'twitter:description', content: PAGE_DESCRIPTION },
    ],
    links: [
      { rel: 'canonical', href: CANONICAL_URL },
      { rel: 'alternate', type: 'text/markdown', href: '/index.md' },
      { rel: 'describedby', href: '/llms.txt' },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      {
        rel: 'preload',
        href: '/fonts/anton.woff2',
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'preload',
        href: '/fonts/openmono-kinky-400.woff2',
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'preload',
        href: '/fonts/openmono-brand-700.woff2',
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'preload',
        href: '/fonts/openmono-cond-500.woff2',
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      { rel: 'stylesheet', href: appCss },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang='en'>
      <head>
        <HeadContent />
      </head>
      <body style={{ margin: 0, background: '#090909' }}>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
