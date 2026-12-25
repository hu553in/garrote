import { createFileRoute } from '@tanstack/react-router';

import { renderLlmsTxt, SITE_META } from '../content/agent-doc';

const HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  Link: '</llms.txt>; rel="describedby"',
};

export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: () =>
        new Response(renderLlmsTxt(SITE_META), {
          status: 200,
          headers: HEADERS,
        }),
      HEAD: () => new Response(null, { status: 200, headers: HEADERS }),
    },
  },
});
