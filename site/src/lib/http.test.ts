import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { handleSiteRequest } from './http';

const REPO_INSTALL_SH = readFileSync(resolve(import.meta.dirname, '../../../install.sh'), 'utf8');

const mockHtml = () =>
  new Response('<!doctype html><main>Garrote</main>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });

function varyTokens(res: Response): string[] {
  return (res.headers.get('vary') ?? '')
    .split(',')
    .map(part => part.trim().toLowerCase())
    .filter(Boolean)
    .toSorted();
}

describe('handleSiteRequest', () => {
  test('returns 405 Method Not Allowed with Allow header on root and secondary paths', async () => {
    const responses = await Promise.all([
      handleSiteRequest(new Request('https://garrote.hu553in.dev/', { method: 'POST' }), mockHtml),
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev/llms.txt', { method: 'POST' }),
        mockHtml
      ),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, HEAD');
    }
  });

  test('returns 406 for unacceptable Accept on / for GET and HEAD', async () => {
    const res = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', { headers: { Accept: 'application/json' } }),
      mockHtml
    );
    expect(res.status).toBe(406);
    expect(varyTokens(res)).toEqual(['accept']);
    expect(res.headers.get('link')).toContain('type="text/html"');
    expect(res.headers.get('link')).toContain('type="text/markdown"');
    const body = await res.text();
    expect(body).toContain('text/html');
    expect(body).toContain('text/markdown');

    const head406 = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', {
        method: 'HEAD',
        headers: { Accept: 'application/json' },
      }),
      mockHtml
    );
    expect(head406.status).toBe(406);
    expect(await head406.text()).toBe('');
  });

  test('returns full markdown reference with canonical, HTML alternate, and Vary on Accept: text/markdown', async () => {
    const [negotiated, direct] = await Promise.all([
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev/', { headers: { Accept: 'text/markdown' } }),
        mockHtml
      ),
      handleSiteRequest(new Request('https://garrote.hu553in.dev/index.md'), mockHtml),
    ]);
    expect(negotiated.status).toBe(200);
    expect(negotiated.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(negotiated.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(varyTokens(negotiated)).toEqual(['accept']);
    expect(negotiated.headers.get('link')).toContain(
      '<https://garrote.hu553in.dev/>; rel="canonical"'
    );
    expect(negotiated.headers.get('link')).toContain('</>; rel="alternate"; type="text/html"');
    expect(negotiated.headers.get('link')).toContain('</llms.txt>; rel="describedby"');
    const [negotiatedBody, directBody] = await Promise.all([negotiated.text(), direct.text()]);
    expect(negotiatedBody).toBe(directBody);
    expect(negotiatedBody).toContain('## JSON v1 contract');
  });

  test('returns empty body for HEAD on markdown and cancels upstream HTML stream', async () => {
    const mdHead = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', {
        method: 'HEAD',
        headers: { Accept: 'text/markdown' },
      }),
      mockHtml
    );
    expect(mdHead.status).toBe(200);
    expect(mdHead.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await mdHead.text()).toBe('');

    let canceled = false;
    const htmlHead = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', {
        method: 'HEAD',
        headers: { Accept: 'TEXT/HTML' },
      }),
      () =>
        new Response(
          new ReadableStream({
            cancel() {
              canceled = true;
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
    );
    expect(htmlHead.status).toBe(200);
    expect(varyTokens(htmlHead)).toEqual(['accept']);
    expect(htmlHead.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(await htmlHead.text()).toBe('');
    expect(canceled).toBe(true);
  });

  test('normalizes HTML Accept to lowercase for SSR, merges Vary without duplicates, and preserves upstream headers', async () => {
    const forwardedAccepts: Array<string | null> = [];
    const [res, wildcardRes] = await Promise.all([
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev/', {
          headers: { Accept: 'TEXT/HTML;charset=utf-8' },
        }),
        req => {
          forwardedAccepts.push(req.headers.get('accept'));
          return new Response('<!doctype html><main>Garrote</main>', {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              Vary: 'Accept-Encoding',
              'Cache-Control': 'private, no-store',
              Link: '</fonts/anton.woff2>; rel="preload"',
            },
          });
        }
      ),
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev/', {
          headers: { Accept: 'text/*' },
        }),
        req => {
          forwardedAccepts.push(req.headers.get('accept'));
          return mockHtml();
        }
      ),
    ]);
    expect(res.status).toBe(200);
    expect(wildcardRes.status).toBe(200);
    expect(await res.text()).toBe('<!doctype html><main>Garrote</main>');
    expect(forwardedAccepts).toHaveLength(2);
    for (const forwarded of forwardedAccepts) {
      expect(forwarded).toContain('text/html');
    }
    expect(varyTokens(res)).toEqual(['accept', 'accept-encoding']);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('link')).toContain('</fonts/anton.woff2>; rel="preload"');
    expect(res.headers.get('link')).toContain('</index.md>');
    expect(res.headers.get('link')).toContain('</llms.txt>; rel="describedby"');

    const alreadyVaryAccept = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', { headers: { Accept: 'text/html' } }),
      () =>
        new Response('ok', {
          status: 200,
          headers: { Vary: 'Accept-Encoding, accept' },
        })
    );
    expect(varyTokens(alreadyVaryAccept)).toEqual(['accept', 'accept-encoding']);
  });

  test('does not attach public Cache-Control or Link to non-2xx SSR responses', async () => {
    const res = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/', { headers: { Accept: 'text/html' } }),
      () => new Response('boom', { status: 500 })
    );
    expect(res.status).toBe(500);
    expect(varyTokens(res)).toEqual(['accept']);
    expect(res.headers.get('cache-control')).toBeNull();
    expect(res.headers.get('link')).toBeNull();
  });

  test('serves static routes directly without calling SSR and matches source installer bytes', async () => {
    let ssrCalled = false;
    const failSsr = () => {
      ssrCalled = true;
      return new Response('unexpected', { status: 500 });
    };

    const indexMd = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/INDEX.MD/', {
        headers: { Accept: 'application/json' },
      }),
      failSsr
    );
    expect(indexMd.status).toBe(200);
    expect(indexMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(indexMd.headers.get('link')).toContain('</>; rel="alternate"; type="text/html"');
    expect(await indexMd.text()).toContain('## JSON v1 contract');

    const llmsGet = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/llms.txt'),
      failSsr
    );
    expect(llmsGet.status).toBe(200);
    expect(llmsGet.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(llmsGet.headers.get('link')).toBeNull();
    expect(await llmsGet.text()).toContain('/index.md)');

    const llmsHead = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/llms.txt', { method: 'HEAD' }),
      failSsr
    );
    expect(llmsHead.status).toBe(200);
    expect(llmsHead.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await llmsHead.text()).toBe('');

    const installRes = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/install.sh'),
      failSsr
    );
    expect(installRes.status).toBe(200);
    expect(installRes.headers.get('content-type')).toBe('text/x-shellscript; charset=utf-8');
    expect(await installRes.text()).toBe(REPO_INSTALL_SH);

    const robotsRes = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/robots.txt'),
      failSsr
    );
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await robotsRes.text()).toContain('Content-Signal: search=yes');
    expect(ssrCalled).toBe(false);
  });

  test('returns negotiated 404 for unknown paths, multi-slash paths, .md variants, and /_serverFn/', async () => {
    const html404 = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/_serverFn/', {
        headers: { Accept: 'text/html' },
      }),
      mockHtml
    );
    expect(html404.status).toBe(404);
    expect(html404.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(varyTokens(html404)).toEqual(['accept']);
    expect(html404.headers.get('link')).toBe('</llms.txt>; rel="describedby"');
    const html404Body = await html404.text();
    const anchorHrefs: string[] = [];
    new HTMLRewriter()
      .on('a[href]', {
        element(el) {
          const href = el.getAttribute('href');
          if (href !== null) {
            anchorHrefs.push(href);
          }
        },
      })
      .transform(html404Body);
    expect(anchorHrefs).toEqual(['/', '/llms.txt', '/index.md']);

    const jsonAccept404 = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/missing', {
        headers: { Accept: 'application/json' },
      }),
      mockHtml
    );
    expect(jsonAccept404.status).toBe(404);
    expect(jsonAccept404.headers.get('content-type')).toBe('text/html; charset=utf-8');

    const multiSlashResponses = await Promise.all([
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev//', { headers: { Accept: 'text/html' } }),
        mockHtml
      ),
      handleSiteRequest(
        new Request('https://garrote.hu553in.dev//', { headers: { Accept: 'text/markdown' } }),
        mockHtml
      ),
      handleSiteRequest(new Request('https://garrote.hu553in.dev/index.md//'), mockHtml),
      handleSiteRequest(new Request('https://garrote.hu553in.dev/llms.txt///'), mockHtml),
    ]);
    for (const res of multiSlashResponses) {
      expect(res.status).toBe(404);
    }

    const encodedStatic = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/install%2Esh'),
      mockHtml
    );
    expect(encodedStatic.status).toBe(200);
    expect(encodedStatic.headers.get('content-type')).toBe('text/x-shellscript; charset=utf-8');

    const encodedSlash = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/install.sh%2F'),
      mockHtml
    );
    expect(encodedSlash.status).toBe(404);

    const mdExt404 = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/missing%2EMD/', {
        headers: { Accept: 'text/html' },
      }),
      mockHtml
    );
    expect(mdExt404.status).toBe(404);
    expect(mdExt404.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await mdExt404.text()).toMatch(/\[[^\]]+\]\([^)]*\/llms\.txt\)/u);

    const mdAcceptHead404 = await handleSiteRequest(
      new Request('https://garrote.hu553in.dev/missing', {
        method: 'HEAD',
        headers: { Accept: 'text/markdown' },
      }),
      mockHtml
    );
    expect(mdAcceptHead404.status).toBe(404);
    expect(mdAcceptHead404.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await mdAcceptHead404.text()).toBe('');
  });
});
