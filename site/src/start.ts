import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start';

import { BENCHMARK_DATA, renderIndexMarkdown, SITE_META } from './content/agent-doc';
import { negotiateAccept } from './lib/accept';

const CANONICAL_ROOT = `${SITE_META.siteUrl.replace(/\/$/u, '')}/`;
const HTML_LINK_HEADER =
  '</index.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"';
const MARKDOWN_LINK_HEADER = `<${CANONICAL_ROOT}>; rel="canonical", </>; rel="alternate"; type="text/html", </llms.txt>; rel="describedby"`;

function appendVary(headers: Headers, value: string) {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', value);
    return;
  }
  const values = existing.split(',').map(v => v.trim().toLowerCase());
  if (!values.includes(value.toLowerCase())) {
    headers.set('Vary', `${existing}, ${value}`);
  }
}

const csrfMiddleware = createCsrfMiddleware({
  filter: ctx => ctx.handlerType === 'serverFn',
});

const contentNegotiationMiddleware = createMiddleware({
  type: 'request',
}).server(async ({ request, pathname, next }) => {
  if (pathname !== '/') {
    return await next();
  }

  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return await next();
  }

  const isHead = method === 'HEAD';
  const format = negotiateAccept(request.headers.get('accept'));

  if (format === 'not-acceptable') {
    return new Response(isHead ? null : 'Not Acceptable\n', {
      status: 406,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        Vary: 'Accept',
      },
    });
  }

  if (format === 'markdown') {
    const body = isHead ? null : renderIndexMarkdown(SITE_META, BENCHMARK_DATA);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
        Link: MARKDOWN_LINK_HEADER,
      },
    });
  }

  const result = await next();
  const headers = new Headers(result.response.headers);
  appendVary(headers, 'Accept');
  headers.set('Link', HTML_LINK_HEADER);

  if (isHead) {
    await result.response.body?.cancel();
  }

  return {
    ...result,
    response: new Response(isHead ? null : result.response.body, {
      status: result.response.status,
      statusText: result.response.statusText,
      headers,
    }),
  };
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware, contentNegotiationMiddleware],
}));
