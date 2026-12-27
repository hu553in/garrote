#!/usr/bin/env bun
import { writeFileSync } from 'node:fs';

import { bindDualStackEphemeral, closeServers } from '../../scripts/proc-helpers';

const MAX_SLEEP_MS = 30_000;
const portFile = process.argv[2];

if (!portFile) {
  console.error('usage: listen.ts <port-file>');
  process.exit(1);
}

const { port, servers } = await bindDualStackEphemeral();
writeFileSync(portFile, String(port), 'utf8');
try {
  await Bun.sleep(MAX_SLEEP_MS);
} finally {
  await closeServers(servers);
}
