import { createFileRoute } from '@tanstack/react-router';

import installScript from '../data/install.sh?raw';

const HEADERS = {
  'Content-Type': 'text/x-shellscript; charset=utf-8',
  'Cache-Control': 'public, max-age=300',
};

export const Route = createFileRoute('/install.sh')({
  server: {
    handlers: {
      GET: () =>
        new Response(installScript, {
          status: 200,
          headers: HEADERS,
        }),
      HEAD: () => new Response(null, { status: 200, headers: HEADERS }),
    },
  },
});
