import { createFileRoute } from '@tanstack/react-router';

const ROBOTS_BODY = `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /
`;

const HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
};

export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: () =>
        new Response(ROBOTS_BODY, {
          status: 200,
          headers: HEADERS,
        }),
      HEAD: () => new Response(null, { status: 200, headers: HEADERS }),
    },
  },
});
