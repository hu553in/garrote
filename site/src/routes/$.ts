import { createFileRoute } from '@tanstack/react-router';

import { renderNotFoundMarkdown, SITE_META } from '../content/agent-doc';
import { negotiateAccept } from '../lib/accept';

function buildNotFoundResponse(request: Request, isHead: boolean): Response {
  const url = new URL(request.url);
  const wantsMarkdown =
    url.pathname.endsWith('.md') || negotiateAccept(request.headers.get('accept')) === 'markdown';

  if (wantsMarkdown) {
    return new Response(isHead ? null : renderNotFoundMarkdown(SITE_META), {
      status: 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
        Link: '</llms.txt>; rel="describedby"',
      },
    });
  }

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>404 — Garrote</title>
  <link rel="icon" href="/favicon.svg" />
  <link rel="describedby" href="/llms.txt" />
  <style>
    body { margin: 0; background: #090909; color: #f2f2f2; font-family: ui-monospace, Menlo, monospace; line-height: 1.65; }
    main { max-width: 60ch; margin: 0 auto; padding: 5rem 1.5rem; }
    h1 { margin: 0 0 1rem; color: #dc1f3a; font-size: 2.5rem; letter-spacing: 0.03em; }
    p { margin: 0 0 1.25rem; color: #8a8a8a; }
    a { color: #dc1f3a; text-decoration: none; margin-right: 1.25rem; }
    a:hover { color: #fff; }
  </style>
</head>
<body>
  <main>
    <h1>404</h1>
    <p>That route does not exist.</p>
    <p><a href="/">home</a><a href="/llms.txt">llms.txt</a><a href="/index.md">index.md</a></p>
  </main>
</body>
</html>
`;

  return new Response(isHead ? null : html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      Vary: 'Accept',
      Link: '</llms.txt>; rel="describedby"',
    },
  });
}

export const Route = createFileRoute('/$')({
  server: {
    handlers: {
      GET: ({ request }) => buildNotFoundResponse(request, false),
      HEAD: ({ request }) => buildNotFoundResponse(request, true),
    },
  },
});
