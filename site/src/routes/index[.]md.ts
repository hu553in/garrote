import { createFileRoute } from '@tanstack/react-router'
import {
  BENCHMARK_DATA,
  SITE_META,
  renderIndexMarkdown,
} from '../content/agent-doc'

const CANONICAL_ROOT = `${SITE_META.siteUrl.replace(/\/$/, '')}/`
const HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  Link: `<${CANONICAL_ROOT}>; rel="canonical", </>; rel="alternate"; type="text/html", </llms.txt>; rel="describedby"`,
}

export const Route = createFileRoute('/index.md')({
  server: {
    handlers: {
      GET: () =>
        new Response(renderIndexMarkdown(SITE_META, BENCHMARK_DATA), {
          status: 200,
          headers: HEADERS,
        }),
      HEAD: () => new Response(null, { status: 200, headers: HEADERS }),
    },
  },
})
