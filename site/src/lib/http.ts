import { INDEX_MARKDOWN, LLMS_TXT, NOT_FOUND_MARKDOWN } from '../content/agent-doc';
import { CANONICAL_ROOT } from '../content/meta';
import installScript from '../data/install.sh?raw';
import { negotiateAccept } from './accept';

const NORMALIZED_HTML_ACCEPT = 'text/html, */*;q=0.1';
const CONTENT_TYPE_HTML = 'text/html; charset=utf-8';
const CONTENT_TYPE_MARKDOWN = 'text/markdown; charset=utf-8';
const CONTENT_TYPE_TEXT = 'text/plain; charset=utf-8';
const CACHE_REVALIDATE = 'public, max-age=0, must-revalidate';
const LINK_DESCRIBEDBY = '</llms.txt>; rel="describedby"';
const LINK_CANONICAL_ROOT = `<${CANONICAL_ROOT}>; rel="canonical"`;
const LINK_ALTERNATE_HTML = '</>; rel="alternate"; type="text/html"';
const LINK_ALTERNATE_MD = '</index.md>; rel="alternate"; type="text/markdown"';
const ROOT_HTML_LINKS = `${LINK_ALTERNATE_MD}, ${LINK_DESCRIBEDBY}`;
const ROOT_MD_LINKS = `${LINK_CANONICAL_ROOT}, ${LINK_ALTERNATE_HTML}, ${LINK_DESCRIBEDBY}`;
const NOT_ACCEPTABLE_LINKS = `${LINK_CANONICAL_ROOT}, ${LINK_ALTERNATE_HTML}, ${LINK_ALTERNATE_MD}, ${LINK_DESCRIBEDBY}`;

const ROBOTS_BODY = `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /
`;

const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>404 | Garrote</title>
  <link rel="icon" href="/favicon.svg" />
  <link rel="describedby" href="/llms.txt" />
  <style>
    body { margin: 0; background: #0a0a0a; color: #f2f2f2; font-family: ui-monospace, Menlo, monospace; line-height: 1.65; }
    main { max-width: 60ch; margin: 0 auto; padding: 5rem 1.5rem; }
    h1 { margin: 0 0 1rem; color: #dc1f3a; font-size: 2.5rem; letter-spacing: 0.03em; }
    p { margin: 0 0 1.25rem; color: #9e9e9e; }
    a { color: #ff4258; text-decoration: none; margin-right: 1.25rem; }
    a:hover, a:focus-visible { color: #ffffff; }
  </style>
</head>
<body>
  <main>
    <h1>404</h1>
    <p>Page not found. Open the home page or the CLI reference.</p>
    <p><a href="/">Home</a> <a href="/llms.txt">llms.txt</a> <a href="/index.md">index.md</a></p>
  </main>
</body>
</html>
`;

interface StaticRoute {
  body: string;
  headers: Record<string, string>;
}

const INDEX_MD_ROUTE: StaticRoute = {
  body: INDEX_MARKDOWN,
  headers: {
    'Content-Type': CONTENT_TYPE_MARKDOWN,
    'Cache-Control': CACHE_REVALIDATE,
    Link: ROOT_MD_LINKS,
  },
};

const STATIC_ROUTES: Readonly<Record<string, StaticRoute>> = {
  '/index.md': INDEX_MD_ROUTE,
  '/llms.txt': {
    body: LLMS_TXT,
    headers: {
      'Content-Type': CONTENT_TYPE_MARKDOWN,
      'Cache-Control': CACHE_REVALIDATE,
    },
  },
  '/install.sh': {
    body: installScript,
    headers: {
      'Content-Type': 'text/x-shellscript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  },
  '/robots.txt': {
    body: ROBOTS_BODY,
    headers: {
      'Content-Type': CONTENT_TYPE_TEXT,
      'Cache-Control': CACHE_REVALIDATE,
    },
  },
};

function appendVaryAccept(headers: Headers): void {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('vary', 'Accept');
    return;
  }
  const hasAccept = existing.split(',').some(part => part.trim().toLowerCase() === 'accept');
  if (!hasAccept) {
    headers.set('vary', `${existing}, Accept`);
  }
}

const UNRESERVED_PCT_RE = /%([0-9a-f]{2})/giu;
const UNRESERVED_CHAR_RE = /^[a-z0-9._~-]$/iu;

function decodeUnreserved(pathname: string): string {
  return pathname.replace(UNRESERVED_PCT_RE, (match, hex: string) => {
    const ch = String.fromCodePoint(Number.parseInt(hex, 16));
    return UNRESERVED_CHAR_RE.test(ch) ? ch : match;
  });
}

function normalizePathname(pathname: string): string {
  if (pathname === '/') {
    return '/';
  }
  const decoded = decodeUnreserved(pathname);
  const trimmed = decoded.endsWith('/') ? decoded.slice(0, -1) : decoded;
  return trimmed === '/' ? decoded : trimmed.toLowerCase();
}

function buildNotFoundResponse(
  request: Request,
  normalizedPath: string,
  isHead: boolean
): Response {
  const wantsMarkdown =
    normalizedPath.endsWith('.md') || negotiateAccept(request.headers.get('accept')) === 'markdown';

  return new Response(isHead ? null : wantsMarkdown ? NOT_FOUND_MARKDOWN : NOT_FOUND_HTML, {
    status: 404,
    headers: {
      'Content-Type': wantsMarkdown ? CONTENT_TYPE_MARKDOWN : CONTENT_TYPE_HTML,
      Vary: 'Accept',
      Link: LINK_DESCRIBEDBY,
    },
  });
}

export async function handleSiteRequest(
  request: Request,
  renderNext: (req: Request) => Promise<Response> | Response
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed. Use GET or HEAD.\n', {
      status: 405,
      headers: {
        Allow: 'GET, HEAD',
        'Content-Type': CONTENT_TYPE_TEXT,
      },
    });
  }

  const isHead = method === 'HEAD';
  const url = new URL(request.url);
  const normalizedPath = normalizePathname(url.pathname);

  if (normalizedPath !== '/') {
    const staticRoute = STATIC_ROUTES[normalizedPath];
    if (staticRoute) {
      return new Response(isHead ? null : staticRoute.body, {
        status: 200,
        headers: staticRoute.headers,
      });
    }
    return buildNotFoundResponse(request, normalizedPath, isHead);
  }

  const format = negotiateAccept(request.headers.get('accept'));

  if (format === 'not-acceptable') {
    return new Response(
      isHead ? null : 'Not Acceptable. Supported types: text/html, text/markdown\n',
      {
        status: 406,
        headers: {
          'Content-Type': CONTENT_TYPE_TEXT,
          Vary: 'Accept',
          Link: NOT_ACCEPTABLE_LINKS,
        },
      }
    );
  }

  if (format === 'markdown') {
    return new Response(isHead ? null : INDEX_MD_ROUTE.body, {
      status: 200,
      headers: {
        ...INDEX_MD_ROUTE.headers,
        Vary: 'Accept',
      },
    });
  }

  const reqHeaders = new Headers(request.headers);
  reqHeaders.set('accept', NORMALIZED_HTML_ACCEPT);
  const normalizedReq = new Request(request, { headers: reqHeaders });
  const response = await renderNext(normalizedReq);

  const resHeaders = new Headers(response.headers);
  appendVaryAccept(resHeaders);
  if (response.ok) {
    resHeaders.append('Link', ROOT_HTML_LINKS);
    if (!resHeaders.has('cache-control')) {
      resHeaders.set('Cache-Control', CACHE_REVALIDATE);
    }
  }

  if (isHead) {
    void response.body?.cancel().catch(() => {});
  }

  return new Response(isHead ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: resHeaders,
  });
}
