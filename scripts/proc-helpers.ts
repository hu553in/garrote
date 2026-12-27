import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';

const DUAL_STACK_RETRIES = 32;
const UTF8_DECODER = new TextDecoder();

export interface SyncCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function runCommandSync(cmd: [string, ...string[]]): SyncCommandResult {
  const res = Bun.spawnSync(cmd, {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: res.exitCode ?? -1,
    stdout: UTF8_DECODER.decode(res.stdout),
    stderr: UTF8_DECODER.decode(res.stderr),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getErrorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error['code'] === 'string' ? error['code'] : undefined;
}

export function isExecutableFile(target: string): boolean {
  try {
    if (!statSync(target).isFile()) {
      return false;
    }
    accessSync(target, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isOurProcess(pid: number, token: string): boolean {
  if (token.length === 0) {
    return false;
  }
  const res = runCommandSync(['ps', '-ww', '-p', String(pid), '-o', 'command=']);
  return res.exitCode === 0 && res.stdout.trim().split(/\s+/u).includes(token);
}

export function killIfTokenMatches(pid: number, token: string): void {
  if (!isOurProcess(pid, token)) {
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (getErrorCode(error) !== 'ESRCH') {
      throw error;
    }
  }
}

export function isNonEmptyFile(filePath: string): boolean {
  try {
    return statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

export async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs: number,
  intervalMs = 20
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (await predicate()) {
      return true;
    }
    await Bun.sleep(intervalMs);
  }
  return false;
}

export async function killSubprocess(
  proc: {
    exitCode: number | null;
    signalCode?: number | NodeJS.Signals | null;
    kill: (signal: NodeJS.Signals) => void;
    exited: Promise<number>;
  },
  timeoutMs = 2000
): Promise<boolean> {
  if (proc.exitCode !== null || (proc.signalCode !== undefined && proc.signalCode !== null)) {
    return true;
  }
  proc.kill('SIGKILL');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([
      proc.exited.then(() => 'exited' as const),
      new Promise<'timeout'>(resolve => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      }),
    ]);
    return outcome === 'exited';
  } finally {
    clearTimeout(timer);
  }
}

function localDarwinUnicastAddrs(): { v4Addrs: string[]; v6Addrs: string[] } {
  const v4Set = new Set<string>(['127.0.0.1']);
  const v6Set = new Set<string>(['::1']);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4') {
        v4Set.add(info.address);
      } else if (info.family === 'IPv6') {
        const { address, scopeid } = info;
        v6Set.add(scopeid && !address.includes('%') ? `${address}%${scopeid}` : address);
      }
    }
  }
  return {
    v4Addrs: [...v4Set].toSorted(),
    v6Addrs: [...v6Set].toSorted(),
  };
}

export function listenServer(options: net.ListenOptions): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      socket.destroy();
    });
    const onError = (err: Error) => {
      server.close();
      reject(err);
    };
    server.once('error', onError);
    server.listen(options, () => {
      server.off('error', onError);
      resolve(server);
    });
  });
}

export async function closeServers(servers: readonly net.Server[]): Promise<void> {
  await Promise.all(
    servers.map(
      server =>
        new Promise<void>(resolve => {
          server.close(() => resolve());
        })
    )
  );
}

async function listenOptionalDarwinAddr(
  options: net.ListenOptions,
  mandatory: boolean
): Promise<net.Server | null> {
  try {
    return await listenServer(options);
  } catch (error) {
    if (!mandatory && getErrorCode(error) === 'EADDRNOTAVAIL') {
      return null;
    }
    throw error;
  }
}

async function bindRemainingDualStackAddrs(port: number, bound: net.Server[]): Promise<void> {
  bound.push(await listenServer({ host: '::', port, ipv6Only: true, exclusive: true }));
  if (process.platform === 'darwin') {
    const { v4Addrs, v6Addrs } = localDarwinUnicastAddrs();
    for (const host of v4Addrs) {
      const server = await listenOptionalDarwinAddr(
        { host, port, exclusive: true },
        host === '127.0.0.1'
      );
      if (server !== null) {
        bound.push(server);
      }
    }
    for (const host of v6Addrs) {
      const server = await listenOptionalDarwinAddr(
        { host, port, ipv6Only: true, exclusive: true },
        host === '::1'
      );
      if (server !== null) {
        bound.push(server);
      }
    }
  }
}

async function bindExclusiveDualStack(
  requestedPort: number
): Promise<{ port: number; servers: net.Server[] }> {
  const servers: net.Server[] = [];
  try {
    const s4w = await listenServer({ host: '0.0.0.0', port: requestedPort, exclusive: true });
    servers.push(s4w);
    const addr = s4w.address();
    if (addr === null || typeof addr === 'string') {
      throw new Error('failed to read bound IPv4 address');
    }
    await bindRemainingDualStackAddrs(addr.port, servers);
    return { port: addr.port, servers };
  } catch (error) {
    await closeServers(servers);
    throw error;
  }
}

export async function canBindDualStack(port: number): Promise<boolean> {
  try {
    const { servers } = await bindExclusiveDualStack(port);
    await closeServers(servers);
    return true;
  } catch {
    return false;
  }
}

export async function bindDualStackEphemeral(
  retries = DUAL_STACK_RETRIES
): Promise<{ port: number; servers: net.Server[] }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      return await bindExclusiveDualStack(0);
    } catch (error) {
      if (getErrorCode(error) !== 'EADDRINUSE') {
        throw error;
      }
      lastError = error;
    }
  }
  throw new Error('failed to reserve an exclusive dual-stack ephemeral TCP port', {
    cause: lastError,
  });
}

export function registerShutdownCleanup(cleanup: () => void): () => void {
  const onSigint = () => {
    cleanup();
    process.exit(130);
  };
  const onSigterm = () => {
    cleanup();
    process.exit(143);
  };
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  return () => {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
  };
}
