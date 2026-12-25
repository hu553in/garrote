#!/usr/bin/env bun
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { execFileSync } from 'node:child_process';
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const SCRIPT_PATH = path.resolve(import.meta.filename);
const SLEEPER_SOURCE = path.join(path.dirname(SCRIPT_PATH), 'fixtures', 'sleeper.c');

const EXIT_OK = 0;
const EXIT_INVALID_ARGS = 2;
const EXIT_PARTIAL_ERROR = 3;
const EXIT_NEEDS_CONFIRMATION = 4;
const EXIT_INTERRUPTED = 130;

const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;
const FULL_ARGMAX_DELTAS = [350, 400, 450, 500, 550, 600, 700, 800] as const;
const MIN_ARGMAX_PAD = 64;
const DUAL_STACK_RETRIES = 32;
const PROMPT_TIMEOUT_MS = 5000;
const INTERRUPT_BUDGET_MS = 1500;
const FAST_SIGNAL_BUDGET_MS = 1000;
const BIG_ARG_LEN = 70_000;
const MAX_SLEEP_MS = 30_000;

interface KillResultJson {
  pid: number;
  outcome: string;
  final_signal: string | null;
  stages: string[];
  error: string | null;
}

interface KillReportJson {
  version: number;
  command: string;
  status: string;
  dry_run?: boolean;
  results: KillResultJson[];
}

interface ListProcessJson {
  pid: number;
  cmdline: string;
  ports: string[];
}

interface ListReportJson {
  version: number;
  command: string;
  status: string;
  processes: ListProcessJson[];
  hidden_ports: unknown[];
}

interface ErrorReportJson {
  version: number;
  command: string;
  status: string;
  error: string;
}

interface RunResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

type TrackedProcess = Bun.Subprocess<'ignore', 'pipe' | 'ignore', 'pipe' | 'ignore'>;

function requireCond(cond: boolean, msg: string): asserts cond {
  if (!cond) {
    throw new Error(msg);
  }
}

function sleep(ms: number): Promise<void> {
  return Bun.sleep(ms);
}

function isExecutableFile(target: string): boolean {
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

function killIfTokenMatches(pid: number, token: string): void {
  let cmd: string;
  try {
    cmd = execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return;
  }
  if (cmd.includes(token)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already exited.
    }
  }
}

async function waitFile(filePath: string, timeoutMs = 5000): Promise<string> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (existsSync(filePath) && statSync(filePath).size > 0) {
      return readFileSync(filePath, 'utf8').trim();
    }
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${filePath}`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    return code === 'EPERM';
  }
}

async function waitZombieState(pid: number, timeoutMs = 3000): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const state = execFileSync('ps', ['-o', 'state=', '-p', String(pid)], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (state.startsWith('Z')) {
        return true;
      }
    } catch {
      return false;
    }
    await sleep(20);
  }
  return false;
}

function localDarwinUnicastAddrs(): { v4Addrs: string[]; v6Addrs: string[] } {
  const v4Set = new Set<string>(['127.0.0.1']);
  const v6Set = new Set<string>(['::1']);
  if (process.platform === 'darwin') {
    const out = execFileSync('ifconfig', { encoding: 'utf8' });
    for (const line of out.split('\n')) {
      const m4 = /^\s+inet (\d+\.\d+\.\d+\.\d+)\b/u.exec(line);
      if (m4?.[1]) {
        v4Set.add(m4[1]);
      }
      const m6 = /^\s+inet6 ([0-9a-fA-F:]+)(?:%[^\s]+)?\b/u.exec(line);
      if (m6?.[1] && !m6[1].toLowerCase().startsWith('fe80:')) {
        v6Set.add(m6[1]);
      }
    }
  }
  return {
    v4Addrs: [...v4Set].toSorted(),
    v6Addrs: [...v6Set].toSorted(),
  };
}

function listenServer(options: net.ListenOptions): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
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

async function closeServers(servers: readonly net.Server[]): Promise<void> {
  await Promise.all(
    servers.map(
      server =>
        new Promise<void>(resolve => {
          server.close(() => resolve());
        })
    )
  );
}

async function bindDualStackEphemeral(): Promise<{ port: number; servers: net.Server[] }> {
  const { v4Addrs, v6Addrs } = localDarwinUnicastAddrs();
  for (let attempt = 0; attempt < DUAL_STACK_RETRIES; attempt += 1) {
    const bound: net.Server[] = [];
    try {
      const s4w = await listenServer({ host: '0.0.0.0', port: 0, exclusive: true });
      bound.push(s4w);
      const addr = s4w.address();
      if (addr === null || typeof addr === 'string') {
        throw new Error('failed to read bound IPv4 address');
      }
      const { port } = addr;

      const s6w = await listenServer({ host: '::', port, ipv6Only: true, exclusive: true });
      bound.push(s6w);

      if (process.platform === 'darwin') {
        for (const host of v4Addrs) {
          bound.push(await listenServer({ host, port, exclusive: true }));
        }
        for (const host of v6Addrs) {
          bound.push(await listenServer({ host, port, ipv6Only: true, exclusive: true }));
        }
      }
      return { port, servers: bound };
    } catch {
      await closeServers(bound);
    }
  }
  throw new Error('failed to reserve an exclusive dual-stack ephemeral TCP port');
}

async function runListenFixture(portFile: string): Promise<number> {
  const { port, servers } = await bindDualStackEphemeral();
  writeFileSync(portFile, String(port), 'utf8');
  await sleep(MAX_SLEEP_MS);
  await closeServers(servers);
  return 0;
}

class E2EContext {
  readonly garrote: string;
  readonly tmpdir: string;
  readonly helperBin: string;
  readonly children: TrackedProcess[] = [];
  readonly extraPids = new Map<number, string>();

  constructor(garrote: string, tmpdir: string, helperBin: string) {
    this.garrote = garrote;
    this.tmpdir = tmpdir;
    this.helperBin = helperBin;
  }

  spawnHelper(
    args: string[],
    options?: {
      env?: Record<string, string>;
      stdout?: 'pipe' | 'ignore';
      stderr?: 'pipe' | 'ignore';
    }
  ): TrackedProcess {
    const proc = Bun.spawn([this.helperBin, ...args], {
      stdin: 'ignore',
      stdout: options?.stdout ?? 'ignore',
      stderr: options?.stderr ?? 'ignore',
      ...(options?.env === undefined ? {} : { env: options.env }),
    });
    this.children.push(proc);
    return proc;
  }

  spawnListenFixture(portFile: string): TrackedProcess {
    const proc = Bun.spawn([process.execPath, SCRIPT_PATH, '--fixture', 'listen', portFile], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    this.children.push(proc);
    return proc;
  }

  runGarrote(...args: string[]): RunResult {
    const res = Bun.spawnSync([this.garrote, ...args], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      returncode: res.exitCode ?? -1,
      stdout: new TextDecoder().decode(res.stdout),
      stderr: new TextDecoder().decode(res.stderr),
    };
  }

  async waitExit(proc: TrackedProcess, timeoutMs = 3000): Promise<number> {
    const result = await Promise.race([
      proc.exited,
      sleep(timeoutMs).then(() => 'timeout' as const),
    ]);
    if (result === 'timeout') {
      throw new Error(`timed out waiting for pid ${proc.pid} to exit`);
    }
    return result;
  }

  async cleanup(): Promise<void> {
    for (const proc of this.children) {
      if (proc.exitCode === null) {
        try {
          proc.kill('SIGKILL');
          await Promise.race([proc.exited, sleep(2000)]);
        } catch {
          // Process already exited.
        }
      }
    }
    for (const [pid, token] of this.extraPids) {
      killIfTokenMatches(pid, token);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  requireCond(isRecord(parsed), `expected JSON object, got: ${raw}`);
  return parsed;
}

function parseKillReport(raw: string): KillReportJson {
  const obj = parseJsonRecord(raw);
  requireCond(typeof obj['version'] === 'number', `missing version in ${raw}`);
  requireCond(typeof obj['command'] === 'string', `missing command in ${raw}`);
  requireCond(typeof obj['status'] === 'string', `missing status in ${raw}`);
  requireCond(Array.isArray(obj['results']), `missing results in ${raw}`);
  const results: KillResultJson[] = obj['results'].map(item => {
    requireCond(isRecord(item), `invalid result item in ${raw}`);
    requireCond(typeof item['pid'] === 'number', `invalid result pid in ${raw}`);
    requireCond(typeof item['outcome'] === 'string', `invalid result outcome in ${raw}`);
    const finalSignal = item['final_signal'];
    requireCond(
      finalSignal === null || typeof finalSignal === 'string',
      `invalid final_signal in ${raw}`
    );
    requireCond(
      Array.isArray(item['stages']) && item['stages'].every(s => typeof s === 'string'),
      `invalid stages in ${raw}`
    );
    const err = item['error'];
    requireCond(err === null || typeof err === 'string', `invalid error in ${raw}`);
    return {
      pid: item['pid'],
      outcome: item['outcome'],
      final_signal: finalSignal,
      stages: item['stages'],
      error: err,
    };
  });
  return {
    version: obj['version'],
    command: obj['command'],
    status: obj['status'],
    ...(typeof obj['dry_run'] === 'boolean' ? { dry_run: obj['dry_run'] } : {}),
    results,
  };
}

function parseListReport(raw: string): ListReportJson {
  const obj = parseJsonRecord(raw);
  requireCond(typeof obj['version'] === 'number', `missing version in ${raw}`);
  requireCond(typeof obj['command'] === 'string', `missing command in ${raw}`);
  requireCond(typeof obj['status'] === 'string', `missing status in ${raw}`);
  requireCond(Array.isArray(obj['processes']), `missing processes in ${raw}`);
  requireCond(Array.isArray(obj['hidden_ports']), `missing hidden_ports in ${raw}`);
  const processes: ListProcessJson[] = obj['processes'].map(item => {
    requireCond(isRecord(item), `invalid process item in ${raw}`);
    requireCond(typeof item['pid'] === 'number', `invalid process pid in ${raw}`);
    requireCond(typeof item['cmdline'] === 'string', `invalid process cmdline in ${raw}`);
    requireCond(
      Array.isArray(item['ports']) && item['ports'].every(p => typeof p === 'string'),
      `invalid process ports in ${raw}`
    );
    return {
      pid: item['pid'],
      cmdline: item['cmdline'],
      ports: item['ports'],
    };
  });
  return {
    version: obj['version'],
    command: obj['command'],
    status: obj['status'],
    processes,
    hidden_ports: obj['hidden_ports'],
  };
}

function parseErrorReport(raw: string): ErrorReportJson {
  const obj = parseJsonRecord(raw);
  requireCond(typeof obj['version'] === 'number', `missing version in ${raw}`);
  requireCond(typeof obj['command'] === 'string', `missing command in ${raw}`);
  requireCond(typeof obj['status'] === 'string', `missing status in ${raw}`);
  requireCond(typeof obj['error'] === 'string', `missing error in ${raw}`);
  return {
    version: obj['version'],
    command: obj['command'],
    status: obj['status'],
    error: obj['error'],
  };
}

async function testCooperativeSigint(ctx: E2EContext): Promise<void> {
  const ready = path.join(ctx.tmpdir, 'coop.ready');
  const proc = ctx.spawnHelper(['--coop', ready]);
  await waitFile(ready);
  const res = ctx.runGarrote('--json', String(proc.pid));
  requireCond(
    res.returncode === EXIT_OK,
    `coop rc=${res.returncode} stdout=${res.stdout} stderr=${res.stderr}`
  );
  const data = parseKillReport(res.stdout);
  const first = data.results[0];
  requireCond(
    data.version === 1 && data.command === 'kill' && data.status === 'ok',
    JSON.stringify(data)
  );
  requireCond(first?.outcome === 'killed', JSON.stringify(data));
  requireCond(first.final_signal === 'SIGINT', JSON.stringify(data));
  requireCond(JSON.stringify(first.stages) === JSON.stringify(['SIGINT']), JSON.stringify(data));
  await ctx.waitExit(proc);
  console.log('  PASS: cooperative child stops at SIGINT stage 1');
}

async function testStubbornBleedSigkill(ctx: E2EContext): Promise<void> {
  const ready = path.join(ctx.tmpdir, 'stubborn.ready');
  const proc = ctx.spawnHelper(['--stubborn', ready]);
  await waitFile(ready);
  const res = ctx.runGarrote('--timeout', '400ms', '--json', String(proc.pid));
  requireCond(
    res.returncode === EXIT_OK,
    `stubborn rc=${res.returncode} stdout=${res.stdout} stderr=${res.stderr}`
  );
  const data = parseKillReport(res.stdout);
  const first = data.results[0];
  requireCond(data.status === 'ok', JSON.stringify(data));
  requireCond(first?.outcome === 'killed', JSON.stringify(data));
  requireCond(first.final_signal === 'SIGKILL', JSON.stringify(data));
  const expectedStages =
    process.platform === 'darwin' ? ['SIGINT', 'SIGTERM', 'SIGKILL'] : ['SIGTERM', 'SIGKILL'];
  requireCond(
    JSON.stringify(first.stages) === JSON.stringify(expectedStages),
    JSON.stringify(data)
  );
  await ctx.waitExit(proc);
  console.log('  PASS: stubborn child escalates to SIGKILL with --timeout 400ms');
}

async function testFireAndForgetUsr1(ctx: E2EContext): Promise<void> {
  const ready = path.join(ctx.tmpdir, 'usr1.ready');
  const got = path.join(ctx.tmpdir, 'usr1.got');
  const proc = ctx.spawnHelper(['--usr1', ready, got]);
  await waitFile(ready);
  const t0 = performance.now();
  const res = ctx.runGarrote('-s', 'USR1', '--json', String(proc.pid));
  const elapsedMs = performance.now() - t0;
  requireCond(
    res.returncode === EXIT_OK,
    `usr1 rc=${res.returncode} stdout=${res.stdout} stderr=${res.stderr}`
  );
  requireCond(
    elapsedMs < FAST_SIGNAL_BUDGET_MS,
    `-s USR1 took too long: ${(elapsedMs / 1000).toFixed(2)}s`
  );
  const data = parseKillReport(res.stdout);
  const first = data.results[0];
  requireCond(first?.outcome === 'signal_sent', JSON.stringify(data));
  requireCond(first.final_signal === 'SIGUSR1', JSON.stringify(data));
  requireCond((await waitFile(got)) === 'GOT_USR1', 'child did not record SIGUSR1');
  requireCond(proc.exitCode === null, 'child should still be alive after USR1');
  proc.kill('SIGKILL');
  await ctx.waitExit(proc);
  console.log('  PASS: -s USR1 fire-and-forget delivered without waiting');
}

async function testForkWithoutTree(ctx: E2EContext): Promise<void> {
  const kidsFile = path.join(ctx.tmpdir, 'kids4.txt');
  const tok = `garrote_e2e_notree_${process.pid}`;
  const proc = ctx.spawnHelper(['--fork', kidsFile, tok]);
  const childPids = (await waitFile(kidsFile)).split(/\s+/u).map(Number);
  requireCond(childPids.length === 2, `unexpected child pids: ${JSON.stringify(childPids)}`);
  const [c1, c2] = childPids;
  requireCond(c1 !== undefined && c2 !== undefined, 'missing forked child pids');
  ctx.extraPids.set(c1, tok);
  ctx.extraPids.set(c2, tok);

  const res = ctx.runGarrote('--timeout', '400ms', String(proc.pid));
  requireCond(res.returncode === EXIT_OK, `notree rc=${res.returncode} stderr=${res.stderr}`);
  await ctx.waitExit(proc);
  requireCond(isAlive(c1) && isAlive(c2), 'children should survive without --tree');
  for (const childPid of [c1, c2]) {
    killIfTokenMatches(childPid, tok);
    ctx.extraPids.delete(childPid);
  }
  console.log('  PASS: forking parent without --tree kills only parent');
}

async function testForkWithTree(ctx: E2EContext): Promise<void> {
  const kidsFile = path.join(ctx.tmpdir, 'kids5.txt');
  const tok = `garrote_e2e_tree_${process.pid}`;
  const proc = ctx.spawnHelper(['--fork-ignore-sigint', kidsFile, tok]);
  const childPids = (await waitFile(kidsFile)).split(/\s+/u).map(Number);
  requireCond(childPids.length === 2, `unexpected child pids: ${JSON.stringify(childPids)}`);
  const [c1, c2] = childPids;
  requireCond(c1 !== undefined && c2 !== undefined, 'missing forked child pids');
  ctx.extraPids.set(c1, tok);
  ctx.extraPids.set(c2, tok);

  const res = ctx.runGarrote('--tree', '--timeout', '400ms', String(proc.pid));
  requireCond(res.returncode === EXIT_OK, `tree rc=${res.returncode} stderr=${res.stderr}`);
  await ctx.waitExit(proc);
  const deadline = performance.now() + 2000;
  while (performance.now() < deadline && (isAlive(c1) || isAlive(c2))) {
    await sleep(50);
  }
  requireCond(!isAlive(c1) && !isAlive(c2), `tree children survived: ${JSON.stringify(childPids)}`);
  ctx.extraPids.delete(c1);
  ctx.extraPids.delete(c2);
  console.log('  PASS: forking parent with --tree kills entire subtree');
}

async function testEphemeralTcpPort(ctx: E2EContext): Promise<void> {
  const portFile = path.join(ctx.tmpdir, 'port.txt');
  const proc = ctx.spawnListenFixture(portFile);
  const port = Number(await waitFile(portFile));

  const rl = ctx.runGarrote('list', '--ports', '--json');
  requireCond(rl.returncode === EXIT_OK, `list --ports rc=${rl.returncode} stderr=${rl.stderr}`);
  const dl = parseListReport(rl.stdout);
  requireCond(
    dl.version === 1 && dl.command === 'list' && dl.status === 'ok',
    `bad list payload: ${JSON.stringify(dl)}`
  );
  const matchedProc = dl.processes.filter(pr => pr.pid === proc.pid);
  requireCond(
    matchedProc.length === 1,
    `expected pid ${proc.pid} in list --ports: ${JSON.stringify(dl)}`
  );
  requireCond(
    matchedProc[0]?.ports.includes(`tcp:${port}`) === true,
    `missing tcp:${port} in ${JSON.stringify(matchedProc[0])}`
  );

  const rpCheck = ctx.runGarrote('list', '--ports', '--json', `:${port}`);
  requireCond(
    rpCheck.returncode === EXIT_OK,
    `exclusive port check rc=${rpCheck.returncode} stderr=${rpCheck.stderr}`
  );
  const dpCheck = parseListReport(rpCheck.stdout);
  requireCond(
    dpCheck.hidden_ports.length === 0,
    `unexpected hidden listener on :${port}: ${JSON.stringify(dpCheck)}`
  );
  requireCond(
    JSON.stringify(dpCheck.processes.map(pr => pr.pid)) === JSON.stringify([proc.pid]),
    `unrelated listener on :${port}: ${JSON.stringify(dpCheck)}`
  );

  const rDry = ctx.runGarrote('--dry-run', '--json', `:${port}`);
  requireCond(
    rDry.returncode === EXIT_OK,
    `dry-run port rc=${rDry.returncode} stdout=${rDry.stdout} stderr=${rDry.stderr}`
  );
  const dDry = parseKillReport(rDry.stdout);
  requireCond(
    dDry.status === 'dry_run' && dDry.dry_run === true,
    `bad dry-run status: ${JSON.stringify(dDry)}`
  );
  requireCond(
    dDry.results.length === 1 && dDry.results[0]?.pid === proc.pid,
    `unexpected dry-run target: ${JSON.stringify(dDry)}`
  );
  requireCond(
    dDry.results[0]?.outcome === 'would_kill',
    `unexpected dry-run outcome: ${JSON.stringify(dDry)}`
  );

  const rk = ctx.runGarrote(`pid:${proc.pid}`, '--json');
  requireCond(
    rk.returncode === EXIT_OK,
    `kill fixture pid rc=${rk.returncode} stdout=${rk.stdout} stderr=${rk.stderr}`
  );
  const dk = parseKillReport(rk.stdout);
  requireCond(dk.status === 'ok', `bad kill status: ${JSON.stringify(dk)}`);
  requireCond(
    dk.results.length === 1 && dk.results[0]?.pid === proc.pid,
    `bad kill results: ${JSON.stringify(dk)}`
  );
  await ctx.waitExit(proc);

  const rebindServers: net.Server[] = [];
  try {
    const s4 = await listenServer({ host: '0.0.0.0', port, exclusive: true });
    rebindServers.push(s4);
    const s6 = await listenServer({ host: '::', port, ipv6Only: true, exclusive: true });
    rebindServers.push(s6);
  } finally {
    await closeServers(rebindServers);
  }
  console.log(
    `  PASS: ephemeral TCP :${port} discovered via list/dry-run, killed by verified PID, and re-bound dual-stack`
  );
}

function testGuardrails(ctx: E2EContext): void {
  const rg1 = ctx.runGarrote('1');
  requireCond(rg1.returncode === EXIT_INVALID_ARGS, `garrote 1 rc=${rg1.returncode}`);

  const rg2 = ctx.runGarrote('pid:-1');
  requireCond(rg2.returncode === EXIT_INVALID_ARGS, `garrote pid:-1 rc=${rg2.returncode}`);

  const rg3 = ctx.runGarrote('--all-states', '--json', ':3000');
  requireCond(
    rg3.returncode === EXIT_INVALID_ARGS,
    `garrote --all-states --json rc=${rg3.returncode}`
  );
  const dg3 = parseErrorReport(rg3.stdout);
  requireCond(
    dg3.version === 1 && dg3.command === 'error' && dg3.status === 'invalid_args',
    JSON.stringify(dg3)
  );

  const rg4 = ctx.runGarrote('--json', `pid:${process.pid}`);
  requireCond(
    rg4.returncode === EXIT_PARTIAL_ERROR,
    `ancestor guardrail rc=${rg4.returncode} stdout=${rg4.stdout}`
  );
  const dg4 = parseKillReport(rg4.stdout);
  requireCond(dg4.status === 'partial_error', JSON.stringify(dg4));
  requireCond(dg4.results[0]?.outcome === 'blocked_guardrail', JSON.stringify(dg4));
  console.log('  PASS: guardrails block pid 1, pid:-1, unsupported --all-states, and ancestor PID');
}

async function testNonTtyAmbiguity(ctx: E2EContext): Promise<void> {
  const token = `garrote_e2e_ambig_${process.pid}`;
  const pa1 = ctx.spawnHelper(['--sleep', token, '1']);
  const pa2 = ctx.spawnHelper(['--sleep', token, '2']);
  await sleep(100);
  const ra = ctx.runGarrote('--full', '--json', token);
  requireCond(
    ra.returncode === EXIT_NEEDS_CONFIRMATION,
    `ambig rc=${ra.returncode} stdout=${ra.stdout} stderr=${ra.stderr}`
  );
  const da = parseKillReport(ra.stdout);
  requireCond(
    da.version === 1 && da.command === 'kill' && da.status === 'needs_confirmation',
    JSON.stringify(da)
  );
  requireCond(da.results.length === 2, JSON.stringify(da));
  requireCond(
    pa1.exitCode === null && pa2.exitCode === null,
    'ambiguous processes must not be killed'
  );
  pa1.kill('SIGKILL');
  pa2.kill('SIGKILL');
  await ctx.waitExit(pa1);
  await ctx.waitExit(pa2);
  console.log('  PASS: non-TTY ambiguity returns exit code 4 with valid JSON and sends 0 signals');
}

async function testCtrlCInterrupt(ctx: E2EContext): Promise<void> {
  const ready = path.join(ctx.tmpdir, 'ctrlc.ready');
  const proc = ctx.spawnHelper(['--stubborn', ready]);
  await waitFile(ready);
  const t0 = performance.now();
  const gp = Bun.spawn([ctx.garrote, '--timeout', '4s', '--json', String(proc.pid)], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  try {
    await sleep(250);
    gp.kill('SIGINT');
    const [rc, out, err] = await Promise.all([
      ctx.waitExit(gp),
      new Response(gp.stdout).text(),
      new Response(gp.stderr).text(),
    ]);
    const elapsedMs = performance.now() - t0;
    requireCond(rc === EXIT_INTERRUPTED, `ctrl-c rc=${rc} out=${out} err=${err}`);
    requireCond(
      elapsedMs < INTERRUPT_BUDGET_MS,
      `ctrl-c did not interrupt promptly: ${(elapsedMs / 1000).toFixed(2)}s`
    );
    const data = parseKillReport(out);
    requireCond(data.status === 'interrupted', JSON.stringify(data));
  } finally {
    if (gp.exitCode === null) {
      gp.kill('SIGKILL');
      await Promise.race([gp.exited, sleep(2000)]);
    }
    proc.kill('SIGKILL');
    await ctx.waitExit(proc);
  }
  console.log('  PASS: live Ctrl-C interrupts bleed promptly with exit code 130 and JSON report');
}

async function verifyDarwinFullArgmaxNoLeak(ctx: E2EContext): Promise<void> {
  const libc = dlopen('/usr/lib/libSystem.B.dylib', {
    sysctl: {
      args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
      returns: FFIType.i32,
    },
  });
  const argmaxVal = Number(
    execFileSync('sysctl', ['-n', 'kern.argmax'], { encoding: 'utf8' }).trim()
  );
  const probeBuf = new Uint8Array(argmaxVal);
  let targetProc: TrackedProcess | null = null;

  for (const delta of FULL_ARGMAX_DELTAS) {
    const pad = argmaxVal - delta;
    if (pad <= MIN_ARGMAX_PAD) {
      continue;
    }
    const half = Math.floor(pad / 2);
    const bigEnv = {
      PATH: '/usr/bin:/bin',
      A: 'X'.repeat(half),
      GARROTE_ARGMAX_ENV_CANARY: `TOPSECRET_${'Y'.repeat(pad - half)}`,
    };
    let cand: TrackedProcess;
    try {
      cand = ctx.spawnHelper(['--sleep', 'arg1'], { env: bigEnv });
    } catch {
      continue;
    }
    await sleep(50);
    const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, cand.pid]);
    const probeSz = new BigUint64Array([BigInt(argmaxVal)]);
    const ret = libc.symbols.sysctl(ptr(mib), 3, ptr(probeBuf), ptr(probeSz), null, 0n);
    if (ret === 0 && Number(probeSz[0]) === argmaxVal) {
      targetProc = cand;
      break;
    }
    cand.kill('SIGKILL');
    await ctx.waitExit(cand);
  }

  requireCond(targetProc !== null, 'failed to reproduce full-KERN_ARGMAX front-truncated buffer');
  const res = ctx.runGarrote('list', '--json', `pid:${targetProc.pid}`);
  requireCond(
    res.returncode === EXIT_OK,
    `argmax fixture rc=${res.returncode} stderr=${res.stderr}`
  );
  requireCond(
    !res.stdout.includes('GARROTE_ARGMAX_ENV_CANARY'),
    `ARGMAX ENVP KEY LEAKED: ${res.stdout}`
  );
  requireCond(
    !res.stdout.includes('TOPSECRET_'),
    `ARGMAX ENVP VALUE LEAKED: ${res.stdout.slice(0, 200)}`
  );
  requireCond(
    !res.stdout.includes('XXXXX'),
    `ARGMAX ENVP PAYLOAD LEAKED: ${res.stdout.slice(0, 200)}`
  );
  const data = parseListReport(res.stdout);
  requireCond(
    data.processes.length === 1 && data.processes[0]?.cmdline === '',
    JSON.stringify(data)
  );
  targetProc.kill('SIGKILL');
  await ctx.waitExit(targetProc);
}

async function readLineFromStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let acc = '';
  try {
    while (!acc.includes('\n')) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      acc += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return acc;
}

async function testArgv0AndArgmaxNoEnvpLeak(ctx: E2EContext): Promise<void> {
  const canaryEnv = { PATH: '/usr/bin:/bin', GARROTE_SECRET_CANARY: 'leak_check' };
  const pEmpty = ctx.spawnHelper(['--reexec-empty-argv0', 'garrote_empty_argv0_marker'], {
    env: canaryEnv,
    stdout: 'pipe',
  });
  const { stdout: emptyStdout } = pEmpty;
  requireCond(
    emptyStdout !== null && emptyStdout !== undefined,
    'missing stdout pipe for empty-argv0 helper'
  );
  const line = await readLineFromStream(emptyStdout);
  requireCond(line === 'ok\n', `empty-argv0 helper failed to re-exec: ${JSON.stringify(line)}`);

  const rEmpty = ctx.runGarrote('list', '--json', `pid:${pEmpty.pid}`);
  requireCond(
    rEmpty.returncode === EXIT_OK,
    `empty argv0 rc=${rEmpty.returncode} out=${rEmpty.stdout} err=${rEmpty.stderr}`
  );
  requireCond(!rEmpty.stdout.includes('GARROTE_SECRET_CANARY'), `ENVP LEAKED: ${rEmpty.stdout}`);
  requireCond(!rEmpty.stdout.includes('leak_check'), `ENVP VALUE LEAKED: ${rEmpty.stdout}`);
  requireCond(!rEmpty.stdout.includes('PATH='), `ENVP PATH LEAKED: ${rEmpty.stdout}`);
  const dEmpty = parseListReport(rEmpty.stdout);
  requireCond(
    dEmpty.processes.length === 1 && dEmpty.processes[0]?.pid === pEmpty.pid,
    JSON.stringify(dEmpty)
  );
  requireCond(
    dEmpty.processes[0]?.cmdline === ' garrote_empty_argv0_marker',
    JSON.stringify(dEmpty)
  );
  pEmpty.kill('SIGKILL');
  await ctx.waitExit(pEmpty);

  const bigSentinel = 'GARROTE_BIGARG_TAIL_SENTINEL';
  const bigArg = `${'x'.repeat(BIG_ARG_LEN)}${bigSentinel}`;
  const readyBig = path.join(ctx.tmpdir, 'bigarg.ready');
  const pBig = ctx.spawnHelper(['--sleep-ready', readyBig, bigArg]);
  await waitFile(readyBig);
  const rBig = ctx.runGarrote('list', '--json', `pid:${pBig.pid}`);
  requireCond(rBig.returncode === EXIT_OK, `bigarg rc=${rBig.returncode} stderr=${rBig.stderr}`);
  const dBig = parseListReport(rBig.stdout);
  requireCond(dBig.processes.length === 1, JSON.stringify(dBig));
  requireCond(
    dBig.processes[0]?.cmdline.includes(bigSentinel) === true,
    'cmdline >65536 bytes was truncated'
  );
  pBig.kill('SIGKILL');
  await ctx.waitExit(pBig);

  if (process.platform === 'darwin') {
    await verifyDarwinFullArgmaxNoLeak(ctx);
  }
  console.log(
    '  PASS: empty argv[0] & full-KERN_ARGMAX never leak envp and >65536-byte cmdline stays intact'
  );
}

async function testUnreapedZombie(ctx: E2EContext): Promise<void> {
  const zombiePidFile = path.join(ctx.tmpdir, 'zombie.pid');
  const parent = ctx.spawnHelper(['--zombie', zombiePidFile]);
  const zombiePid = Number(await waitFile(zombiePidFile));
  requireCond(await waitZombieState(zombiePid), `child ${zombiePid} did not enter zombie state`);

  const rz = ctx.runGarrote('--json', `pid:${zombiePid}`);
  requireCond(
    rz.returncode === EXIT_PARTIAL_ERROR,
    `zombie rc=${rz.returncode} out=${rz.stdout} err=${rz.stderr}`
  );
  const dz = parseKillReport(rz.stdout);
  requireCond(dz.status === 'partial_error', JSON.stringify(dz));
  requireCond(dz.results.length === 1 && dz.results[0]?.outcome === 'zombie', JSON.stringify(dz));
  requireCond((dz.results[0]?.error ?? '').includes(`ppid=${parent.pid}`), JSON.stringify(dz));
  parent.kill('SIGKILL');
  await ctx.waitExit(parent);
  console.log("  PASS: live unreaped zombie returns exit code 3 with outcome 'zombie'");
}

async function testPtyCtrlCPrompt(ctx: E2EContext): Promise<void> {
  const ptyToken = `garrote_e2e_pty_${process.pid}`;
  const pp1 = ctx.spawnHelper(['--sleep', ptyToken, '1']);
  const pp2 = ctx.spawnHelper(['--sleep', ptyToken, '2']);
  await sleep(100);

  let buf = '';
  let promptSeen = false;
  let ctrlCSentAt = 0;
  let resolvePrompt: (() => void) | undefined;
  const promptReady = new Promise<void>(resolve => {
    resolvePrompt = resolve;
  });

  const decoder = new TextDecoder();
  const gpPty = Bun.spawn([ctx.garrote, '--full', ptyToken], {
    terminal: {
      cols: 80,
      rows: 24,
      data(term, chunk) {
        buf += decoder.decode(chunk, { stream: true });
        if (!promptSeen && buf.includes('Kill [a]ll')) {
          promptSeen = true;
          ctrlCSentAt = performance.now();
          term.write('\u0003');
          resolvePrompt?.();
        }
      },
    },
  });

  try {
    await Promise.race([promptReady, sleep(PROMPT_TIMEOUT_MS)]);
    requireCond(promptSeen, `prompt did not appear on PTY: ${JSON.stringify(buf)}`);
    const rcPty = await Promise.race([gpPty.exited, sleep(3000).then(() => 'timeout' as const)]);
    requireCond(
      rcPty !== 'timeout',
      `timed out waiting for PTY Ctrl-C exit: ${JSON.stringify(buf)}`
    );
    const elapsedMs = performance.now() - ctrlCSentAt;
    requireCond(rcPty === EXIT_INTERRUPTED, `PTY Ctrl-C rc=${rcPty} output=${JSON.stringify(buf)}`);
    requireCond(
      elapsedMs < INTERRUPT_BUDGET_MS,
      `PTY Ctrl-C took too long: ${(elapsedMs / 1000).toFixed(2)}s`
    );
    requireCond(
      pp1.exitCode === null && pp2.exitCode === null,
      'prompted processes must not be signaled after Ctrl-C'
    );
  } finally {
    gpPty.terminal?.close();
    if (gpPty.exitCode === null) {
      gpPty.kill('SIGKILL');
      await Promise.race([gpPty.exited, sleep(2000)]);
    }
    pp1.kill('SIGKILL');
    pp2.kill('SIGKILL');
    await ctx.waitExit(pp1);
    await ctx.waitExit(pp2);
  }
  console.log(
    '  PASS: live PTY Ctrl-C interrupts confirmation prompt promptly without Enter (exit 130)'
  );
}

async function runSuite(garroteArg: string): Promise<number> {
  const garrote = path.resolve(garroteArg);
  if (!isExecutableFile(garrote)) {
    console.error(`error: garrote binary not found or not executable at: ${garroteArg}`);
    return 1;
  }

  const ccBin = Bun.which('cc') ?? Bun.which('clang');
  requireCond(ccBin !== null, 'C compiler (cc/clang) required for live E2E fixtures');

  console.log(`Running live E2E tests against ${garrote}`);
  const tmpdir = mkdtempSync(path.join(os.tmpdir(), 'garrote-e2e.'));
  const helperBin = path.join(tmpdir, 'sleeper');
  execFileSync(ccBin, ['-O0', SLEEPER_SOURCE, '-o', helperBin], { stdio: 'inherit' });

  const ctx = new E2EContext(garrote, tmpdir, helperBin);
  try {
    await testCooperativeSigint(ctx);
    await testStubbornBleedSigkill(ctx);
    await testFireAndForgetUsr1(ctx);
    await testForkWithoutTree(ctx);
    await testForkWithTree(ctx);
    await testEphemeralTcpPort(ctx);
    testGuardrails(ctx);
    await testNonTtyAmbiguity(ctx);
    await testCtrlCInterrupt(ctx);
    await testArgv0AndArgmaxNoEnvpLeak(ctx);
    await testUnreapedZombie(ctx);
    await testPtyCtrlCPrompt(ctx);
  } finally {
    await ctx.cleanup();
    rmSync(tmpdir, { recursive: true, force: true });
  }

  console.log('ALL LIVE E2E TESTS PASSED!');
  return 0;
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === '--fixture' && argv[1] === 'listen' && argv[2]) {
    return await runListenFixture(argv[2]);
  }
  return await runSuite(argv[0] ?? './garrote');
}

process.exit(await main(process.argv.slice(2)));
