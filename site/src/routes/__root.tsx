import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';

import { CANONICAL_ROOT } from '../content/meta';

import appCss from '../styles/garrote.css?url';

const PAGE_TITLE = 'Garrote | Native process and port killer in Blood';
const PAGE_DESCRIPTION =
  'Native process and port killer for macOS and Linux written in Blood. Escalates signals with --bleed, stops process trees, protects ancestors, and emits JSON v1.';
const SHARE_IMAGE_URL = new URL('/og.png', CANONICAL_ROOT).href;
const SHARE_IMAGE_ALT = 'Garrote logo and the command "$ garrote :3000". Written in Blood.';

const PRELOADED_FONTS = [
  '/fonts/anton.woff2',
  '/fonts/openmono-kinky-400.woff2',
  '/fonts/openmono-brand-700.woff2',
  '/fonts/openmono-cond-500.woff2',
] as const;

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { title: PAGE_TITLE },
      { name: 'description', content: PAGE_DESCRIPTION },
      { name: 'theme-color', content: '#0a0a0a' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: 'Garrote' },
      { property: 'og:url', content: CANONICAL_ROOT },
      { property: 'og:title', content: PAGE_TITLE },
      { property: 'og:description', content: PAGE_DESCRIPTION },
      { property: 'og:image', content: SHARE_IMAGE_URL },
      { property: 'og:image:type', content: 'image/png' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: SHARE_IMAGE_ALT },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: PAGE_TITLE },
      { name: 'twitter:description', content: PAGE_DESCRIPTION },
      { name: 'twitter:image', content: SHARE_IMAGE_URL },
      { name: 'twitter:image:alt', content: SHARE_IMAGE_ALT },
    ],
    links: [
      { rel: 'canonical', href: CANONICAL_ROOT },
      { rel: 'alternate', type: 'text/markdown', href: '/index.md' },
      { rel: 'describedby', href: '/llms.txt' },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      ...PRELOADED_FONTS.map(href => ({
        rel: 'preload' as const,
        href,
        as: 'font' as const,
        type: 'font/woff2',
        crossOrigin: 'anonymous' as const,
      })),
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
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
