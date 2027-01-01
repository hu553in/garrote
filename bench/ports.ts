#!/usr/bin/env bun
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { closeServers, isExecutableFile, listenServer, waitUntil } from '../scripts/proc-helpers';

const PAIRS = 16;
const PROCESSES = 64;
const CONNECTIONS = 128;
const HOST = '127.0.0.1';

const [before, after, ...extra] = process.argv.slice(2).map(p => path.resolve(p));
if (!before || !after || extra.length > 0) {
  console.error('usage: bun bench/ports.ts <before> <after>');
  process.exit(2);
}
if (process.platform !== 'linux') throw new Error('port comparison requires Linux');

function hash(bin: string): string {
  if (!isExecutableFile(bin)) throw new Error(`not an executable file: ${bin}`);
  return Bun.SHA256.hash(readFileSync(bin), 'hex');
}

function portOf(server: net.Server): number {
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('missing TCP listener address');
  return addr.port;
}

function summary(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = (values.length - 1) / 2;
  return {
    median_ms: (values[Math.floor(mid)]! + values[Math.ceil(mid)]!) / 2,
    min_ms: values[0],
    max_ms: values.at(-1),
  };
}

const sha256 = { before: hash(before), after: hash(after) };
const listener = await listenServer({ host: HOST, port: 0, exclusive: true });
const target = `:${portOf(listener)}`;
const sleepers: Bun.Subprocess[] = [];
const sockets: net.Socket[] = [];
const load = net.createServer(socket => {
  sockets.push(socket);
});
const shutdown = new AbortController();

function interrupt(signal: NodeJS.Signals): void {
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  shutdown.abort();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

function stopSleepers(): void {
  for (const child of sleepers) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
}

async function lookup(bin: string): Promise<number> {
  const start = performance.now();
  const proc = Bun.spawn([bin, 'list', target], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
    signal: shutdown.signal,
    timeout: 5000,
    killSignal: 'SIGKILL',
  });
  const [code, output] = await Promise.all([proc.exited, proc.stdout.text()]);
  const elapsed = performance.now() - start;
  shutdown.signal.throwIfAborted();

  const lines = output.trimEnd().split('\n');
  const cells = lines[1]?.split('|');
  if (
    code !== 0 ||
    lines.length !== 2 ||
    lines[0]?.split('|')[4]?.trim() !== 'PORTS' ||
    cells?.[0]?.trim() !== String(process.pid) ||
    cells[4]?.trim().split(',').includes(`tcp${target}`) !== true
  ) {
    throw new Error(`${bin} list ${target} did not return only PID ${process.pid} (exit ${code})`);
  }
  return elapsed;
}

async function measure(name: string, beforeBin: string, afterBin: string) {
  const processCount = readdirSync('/proc').filter(entry => /^\d+$/u.test(entry)).length;
  const tcpEntries = ['/proc/net/tcp', '/proc/net/tcp6']
    .filter(file => existsSync(file))
    .reduce((n, file) => n + readFileSync(file, 'utf8').trimEnd().split('\n').length - 1, 0);
  await lookup(beforeBin);
  await lookup(afterBin);
  const pairs = [];
  for (let i = 0; i < PAIRS; i++) {
    pairs.push(
      i % 2 === 0
        ? { first: 'before', before_ms: await lookup(beforeBin), after_ms: await lookup(afterBin) }
        : { first: 'after', after_ms: await lookup(afterBin), before_ms: await lookup(beforeBin) }
    );
  }
  if (sleepers.some(p => p.exitCode !== null || p.signalCode !== null)) {
    throw new Error('process load exited early');
  }
  if (sockets.some(socket => socket.destroyed)) throw new Error('connection closed early');
  return {
    name,
    visible_processes: processCount,
    tcp_entries: tcpEntries,
    added_processes: sleepers.length,
    added_tcp_connections: sockets.length / 2,
    before: summary(pairs.map(p => p.before_ms)),
    after: summary(pairs.map(p => p.after_ms)),
    pairs,
  };
}

try {
  const baseline = await measure('baseline', before, after);
  for (let i = 0; i < PROCESSES; i++) {
    sleepers.push(Bun.spawn(['sleep', '120'], { stdio: ['ignore', 'ignore', 'ignore'] }));
  }
  const processes = await measure('processes', before, after);
  stopSleepers();
  await Promise.all(sleepers.map(p => p.exited));
  sleepers.length = 0;

  load.listen(0, HOST);
  await once(load, 'listening');
  const port = portOf(load);
  const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(5000)]);
  signal.throwIfAborted();
  const aborted = once(signal, 'abort');
  for (let i = 0; i < CONNECTIONS; i++) {
    const client = net.connect(port, HOST);
    sockets.push(client);
    await Promise.race([once(client, 'connect'), aborted]);
    signal.throwIfAborted();
  }
  if (!(await waitUntil(() => sockets.length === CONNECTIONS * 2, 2000))) {
    throw new Error('could not establish TCP load');
  }
  load.close();
  const connections = await measure('connections', before, after);
  if (sha256.before !== hash(before) || sha256.after !== hash(after)) {
    throw new Error('binary changed during comparison');
  }
  console.log(
    JSON.stringify(
      {
        host: {
          os: os.type(),
          kernel: os.release(),
          arch: os.machine(),
          cpu: os.cpus()[0]?.model ?? 'unknown',
          cpu_count: os.availableParallelism(),
          bun: Bun.version,
        },
        sha256,
        target,
        owner_pid: process.pid,
        workloads: [baseline, processes, connections],
      },
      null,
      2
    )
  );
} catch (error) {
  if (!shutdown.signal.aborted) throw error;
} finally {
  stopSleepers();
  for (const socket of sockets) {
    if (!socket.destroyed) socket.resetAndDestroy();
  }
  await Promise.all(sleepers.map(p => p.exited));
  await closeServers(load.listening ? [listener, load] : [listener]);
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
