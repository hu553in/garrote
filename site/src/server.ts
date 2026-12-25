import handler, { createServerEntry } from '@tanstack/react-start/server-entry';

import { negotiateAccept } from './lib/accept';

const NORMALIZED_HTML_ACCEPT = 'text/html, */*;q=0.1';

export default createServerEntry({
  async fetch(request, opts) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (
      url.pathname === '/' &&
      (method === 'GET' || method === 'HEAD') &&
      negotiateAccept(request.headers.get('accept')) === 'html'
    ) {
      const headers = new Headers(request.headers);
      headers.set('accept', NORMALIZED_HTML_ACCEPT);
      const normalizedReq = new Request(request, { headers });
      return await handler.fetch(normalizedReq, opts);
    }

    return await handler.fetch(request, opts);
  },
});
