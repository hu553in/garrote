import { dlopen, FFIType, ptr } from 'bun:ffi';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  bindDualStackEphemeral,
  canBindDualStack,
  closeServers,
  getErrorCode,
  isExecutableFile,
  isNonEmptyFile,
  isRecord,
  killIfTokenMatches,
  killSubprocess,
  registerShutdownCleanup,
  runCommandSync,
  type SyncCommandResult,
  waitUntil,
} from '../scripts/proc-helpers';

const FIXTURES_DIR = path.join(path.dirname(path.resolve(import.meta.filename)), 'fixtures');
const SLEEPER_SOURCE = path.join(FIXTURES_DIR, 'sleeper.c');
const LISTEN_FIXTURE = path.join(FIXTURES_DIR, 'listen.ts');
const GARROTE_BIN = path.resolve(process.env['GARROTE_BIN'] ?? './garrote');

const EXIT_OK = 0;
const EXIT_NOT_FOUND = 1;
const EXIT_INVALID_ARGS = 2;
const EXIT_PARTIAL_ERROR = 3;
const EXIT_NEEDS_CONFIRMATION = 4;
const EXIT_INTERRUPTED = 130;

const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;
const FULL_ARGMAX_DELTAS = [350, 400, 450, 500, 550, 600, 700, 800] as const;
const MIN_ARGMAX_PAD = 64;
const PROMPT_TIMEOUT_MS = 5000;
const INTERRUPT_BUDGET_MS = 1500;
const FAST_SIGNAL_BUDGET_MS = 1000;
const BIG_ARG_LEN = 70_000;

interface KillResultJson {
  pid: number;
  ppid: number;
  name: string;
  cmdline: string;
  ports: string[];
  outcome: string;
  final_signal: string | null;
  stages: string[];
  elapsed_ms: number;
  error: string | null;
}

interface KillReportJson {
  version: number;
  command: 'kill';
  status: string;
  dry_run: boolean;
  results: KillResultJson[];
  skipped: unknown[];
  unmatched: string[];
  hidden_ports: unknown[];
  inaccessible_count: number;
}

interface ListProcessJson {
  pid: number;
  ppid: number;
  uid: number;
  name: string;
  cmdline: string;
  state: string;
  rss_bytes: number;
  ports: string[];
}

interface ListReportJson {
  version: number;
  command: 'list';
  status: string;
  processes: ListProcessJson[];
  unmatched: string[];
  hidden_ports: unknown[];
  inaccessible_count: number;
}

type TrackedProcess = Bun.Subprocess<'ignore', 'pipe' | 'ignore', 'pipe' | 'ignore'>;

let tmpdir = '';
let helperBin = '';
let unregisterShutdown: (() => void) | null = null;
const activeChildren: TrackedProcess[] = [];
const extraPids = new Map<number, string>();

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected object for ${label}`);
  }
  return value;
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number') {
    throw new TypeError(`expected number for ${label}`);
  }
  return value;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`expected string for ${label}`);
  }
  return value;
}

function requireNullableString(value: unknown, label: string): string | null {
  if (value !== null && typeof value !== 'string') {
    throw new Error(`expected string | null for ${label}`);
  }
  return value;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`expected boolean for ${label}`);
  }
  return value;
}

function requireStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every((item): item is string => typeof item === 'string')) {
    throw new Error(`expected string[] for ${label}`);
  }
  return value;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`expected array for ${label}`);
  }
  return value;
}

function parseKillReport(raw: string): KillReportJson {
  const obj = requireRecord(JSON.parse(raw), 'kill report');
  expect(obj['command']).toBe('kill');
  const resultsRaw = requireArray(obj['results'], 'results');
  return {
    version: requireNumber(obj['version'], 'version'),
    command: 'kill',
    status: requireString(obj['status'], 'status'),
    dry_run: requireBoolean(obj['dry_run'], 'dry_run'),
    results: resultsRaw.map((item, idx) => {
      const r = requireRecord(item, `results[${idx}]`);
      return {
        pid: requireNumber(r['pid'], `results[${idx}].pid`),
        ppid: requireNumber(r['ppid'], `results[${idx}].ppid`),
        name: requireString(r['name'], `results[${idx}].name`),
        cmdline: requireString(r['cmdline'], `results[${idx}].cmdline`),
        ports: requireStringArray(r['ports'], `results[${idx}].ports`),
        outcome: requireString(r['outcome'], `results[${idx}].outcome`),
        final_signal: requireNullableString(r['final_signal'], `results[${idx}].final_signal`),
        stages: requireStringArray(r['stages'], `results[${idx}].stages`),
        elapsed_ms: requireNumber(r['elapsed_ms'], `results[${idx}].elapsed_ms`),
        error: requireNullableString(r['error'], `results[${idx}].error`),
      };
    }),
    skipped: requireArray(obj['skipped'], 'skipped'),
    unmatched: requireStringArray(obj['unmatched'], 'unmatched'),
    hidden_ports: requireArray(obj['hidden_ports'], 'hidden_ports'),
    inaccessible_count: requireNumber(obj['inaccessible_count'], 'inaccessible_count'),
  };
}

function parseListReport(raw: string): ListReportJson {
  const obj = requireRecord(JSON.parse(raw), 'list report');
  expect(obj['command']).toBe('list');
  const procsRaw = requireArray(obj['processes'], 'processes');
  const hiddenRaw = requireArray(obj['hidden_ports'], 'hidden_ports');
  return {
    version: requireNumber(obj['version'], 'version'),
    command: 'list',
    status: requireString(obj['status'], 'status'),
    processes: procsRaw.map((item, idx) => {
      const p = requireRecord(item, `processes[${idx}]`);
      return {
        pid: requireNumber(p['pid'], `processes[${idx}].pid`),
        ppid: requireNumber(p['ppid'], `processes[${idx}].ppid`),
        uid: requireNumber(p['uid'], `processes[${idx}].uid`),
        name: requireString(p['name'], `processes[${idx}].name`),
        cmdline: requireString(p['cmdline'], `processes[${idx}].cmdline`),
        state: requireString(p['state'], `processes[${idx}].state`),
        rss_bytes: requireNumber(p['rss_bytes'], `processes[${idx}].rss_bytes`),
        ports: requireStringArray(p['ports'], `processes[${idx}].ports`),
      };
    }),
    unmatched: requireStringArray(obj['unmatched'], 'unmatched'),
    hidden_ports: hiddenRaw,
    inaccessible_count: requireNumber(obj['inaccessible_count'], 'inaccessible_count'),
  };
}

function isAlive(pid: number): boolean {
  const signalZeroAlive = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return getErrorCode(error) === 'EPERM';
    }
  };
  if (!signalZeroAlive()) {
    return false;
  }
  const ps = runCommandSync(['ps', '-o', 'state=', '-p', String(pid)]);
  if (ps.exitCode === 0) {
    return !ps.stdout.trim().startsWith('Z');
  }
  return signalZeroAlive();
}

function waitZombieState(pid: number, timeoutMs = 3000): Promise<boolean> {
  return waitUntil(() => {
    const res = runCommandSync(['ps', '-o', 'state=', '-p', String(pid)]);
    return res.exitCode === 0 && res.stdout.trim().startsWith('Z');
  }, timeoutMs);
}

function isStopped(pid: number): boolean {
  const res = runCommandSync(['ps', '-o', 'state=', '-p', String(pid)]);
  return res.exitCode === 0 && res.stdout.trim().startsWith('T');
}

function spawnHelper(
  args: string[],
  options?: {
    env?: Record<string, string>;
    stdout?: 'pipe' | 'ignore';
    stderr?: 'pipe' | 'ignore';
  }
): TrackedProcess {
  const proc = Bun.spawn([helperBin, ...args], {
    stdin: 'ignore',
    stdout: options?.stdout ?? 'ignore',
    stderr: options?.stderr ?? 'ignore',
    ...(options?.env === undefined ? {} : { env: options.env }),
  });
  activeChildren.push(proc);
  return proc;
}

async function waitFile(filePath: string, timeoutMs = 5000, intervalMs = 20): Promise<string> {
  if (await waitUntil(() => isNonEmptyFile(filePath), timeoutMs, intervalMs)) {
    return readFileSync(filePath, 'utf8').trim();
  }
  throw new Error(`timed out waiting for ${filePath}`);
}

async function spawnReadyHelper(
  mode: string,
  readyFileName: string,
  extraArgs: string[] = []
): Promise<TrackedProcess> {
  const ready = path.join(tmpdir, readyFileName);
  const proc = spawnHelper([mode, ready, ...extraArgs]);
  await waitFile(ready);
  return proc;
}

async function spawnForkFixture(
  mode: '--fork' | '--fork-ignore-sigint',
  kidsFileName: string,
  token: string
): Promise<{ proc: TrackedProcess; c1: number; c2: number }> {
  const kidsFile = path.join(tmpdir, kidsFileName);
  const proc = spawnHelper([mode, kidsFile, token]);
  const childPids = (await waitFile(kidsFile)).split(/\s+/u).map(Number);
  expect(childPids).toHaveLength(2);
  const [c1, c2] = childPids;
  if (c1 === undefined || c2 === undefined) {
    throw new Error('expected 2 child PIDs from fork fixture');
  }
  extraPids.set(c1, token);
  extraPids.set(c2, token);
  return { proc, c1, c2 };
}

function spawnListenFixture(portFile: string): TrackedProcess {
  const proc = Bun.spawn([process.execPath, LISTEN_FIXTURE, portFile], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  activeChildren.push(proc);
  return proc;
}

function runGarrote(...args: string[]): SyncCommandResult {
  return runCommandSync([GARROTE_BIN, ...args]);
}

function listSocketOwners(...args: string[]): ListProcessJson[] {
  const listed = runGarrote('list', '--json', ...args);
  const report = parseListReport(listed.stdout);
  const hasTarget = args.some(arg => !arg.startsWith('-'));
  if (!hasTarget) {
    expect(listed.exitCode).toBe(EXIT_OK);
  } else if (report.hidden_ports.length > 0) {
    expect(listed.exitCode).toBe(EXIT_PARTIAL_ERROR);
  } else {
    expect(listed.exitCode).toBe(report.processes.length > 0 ? EXIT_OK : EXIT_NOT_FOUND);
  }
  return report.processes;
}

function expectStdoutWriteError(...args: string[]): void {
  // Blood can reopen closed descriptors on /dev/null. Keep stdout open read-only.
  const res = runCommandSync(['/bin/sh', '-c', 'exec "$@" 1</dev/null', '_', GARROTE_BIN, ...args]);
  expect(res.exitCode).toBe(EXIT_PARTIAL_ERROR);
  expect(res.stderr).toContain('stdout write failed');
}

async function waitExit(
  proc: { pid: number; exited: Promise<number> },
  timeoutMs = 3000
): Promise<number> {
  const result = await Promise.race([
    proc.exited,
    Bun.sleep(timeoutMs).then(() => 'timeout' as const),
  ]);
  if (result === 'timeout') {
    throw new Error(`timed out waiting for pid ${proc.pid} to exit`);
  }
  return result;
}

async function runPtyPrompt(
  args: string[],
  expectedPids: readonly number[],
  response: string | readonly string[] | ((rows: number[]) => string),
  exitTimeoutMs = 3000,
  followUpSend?: string
): Promise<{ exitCode: number; output: string; sentAt: number; exitedAt: number }> {
  let output = '';
  const firstPrompt = Promise.withResolvers<void>();
  const nextPrompt = Promise.withResolvers<void>();
  const termExited = Promise.withResolvers<void>();
  let firstPromptOffset = 0;
  const decoder = new TextDecoder();
  const gpPty = Bun.spawn([GARROTE_BIN, ...args], {
    terminal: {
      cols: 80,
      rows: 24,
      data(_term, chunk) {
        output += decoder.decode(chunk, { stream: true });
        if (firstPromptOffset > 0) {
          if (output.includes('? ', firstPromptOffset)) nextPrompt.resolve();
        } else if (/^Ready to .+ these processes\? /mu.test(output)) {
          firstPromptOffset = output.length;
          firstPrompt.resolve();
        }
      },
      exit() {
        output += decoder.decode();
        termExited.resolve();
      },
    },
  });

  try {
    const terminal = gpPty.terminal;
    if (!terminal) throw new Error('Missing PTY');
    const waitForPrompt = async (prompt: Promise<void>) => {
      const ready = await Promise.race([
        prompt.then(() => true),
        termExited.promise.then(() => false),
        Bun.sleep(PROMPT_TIMEOUT_MS).then(() => false),
      ]);
      if (!ready) throw new Error(`Missing PTY prompt in ${output}`);
    };
    await waitForPrompt(firstPrompt.promise);
    const rows = Array.from(
      output.matchAll(/^ *(\d+) *\| *(\d+) *\|/gmu),
      ([, row, pid], index) => {
        expect(Number(row)).toBe(index + 1);
        return { row: Number(row), pid: Number(pid) };
      }
    );
    const selected =
      typeof response === 'function' ? rows.filter(r => expectedPids.includes(r.pid)) : rows;
    expect(selected.map(r => r.pid).toSorted((a, b) => a - b)).toEqual(
      expectedPids.toSorted((a, b) => a - b)
    );
    const answer = typeof response === 'function' ? response(selected.map(r => r.row)) : response;
    const sentAt = performance.now();
    const chunks = typeof answer === 'string' ? [answer] : answer;
    for (const [index, chunk] of chunks.entries()) {
      if (index > 0) await Bun.sleep(40);
      terminal.write(chunk);
    }
    if (followUpSend !== undefined) {
      await waitForPrompt(nextPrompt.promise);
      terminal.write(followUpSend);
    }
    const exitCode = await waitExit(gpPty, exitTimeoutMs);
    const exitedAt = performance.now();
    await Promise.race([termExited.promise, Bun.sleep(500)]);
    return { exitCode, output, sentAt, exitedAt };
  } finally {
    gpPty.terminal?.close();
    await killSubprocess(gpPty);
  }
}

async function expectStillRunning(proc: TrackedProcess): Promise<void> {
  const exited = await Promise.race([
    proc.exited.then(() => true),
    Bun.sleep(50).then(() => false),
  ]);
  expect(exited).toBe(false);
  expect(proc.exitCode).toBeNull();
  expect(proc.signalCode).toBeNull();
  expect(proc.killed).toBe(false);
  expect(isAlive(proc.pid)).toBe(true);
}

function forceKillAllTrackedSync(): void {
  for (const proc of activeChildren) {
    if (proc.exitCode === null) {
      proc.kill('SIGKILL');
    }
  }
  for (const [pid, token] of extraPids) {
    killIfTokenMatches(pid, token);
  }
}

async function cleanupTracked(): Promise<void> {
  const remaining: TrackedProcess[] = [];
  for (const proc of activeChildren) {
    if (!(await killSubprocess(proc))) {
      remaining.push(proc);
    }
  }
  activeChildren.splice(0, activeChildren.length, ...remaining);
  for (const [pid, token] of extraPids) {
    killIfTokenMatches(pid, token);
  }
  extraPids.clear();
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

async function verifyDarwinFullArgmaxNoLeak(): Promise<void> {
  const libc = dlopen('/usr/lib/libSystem.B.dylib', {
    sysctl: {
      args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
      returns: FFIType.i32,
    },
  });
  const argmaxRes = runCommandSync(['sysctl', '-n', 'kern.argmax']);
  expect(argmaxRes.exitCode).toBe(0);
  const argmaxVal = Number(argmaxRes.stdout.trim());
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
      cand = spawnHelper(['--sleep', 'arg1'], { env: bigEnv });
    } catch {
      continue;
    }
    await Bun.sleep(50);
    const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, cand.pid]);
    const probeSz = new BigUint64Array([BigInt(argmaxVal)]);
    const ret = libc.symbols.sysctl(ptr(mib), 3, ptr(probeBuf), ptr(probeSz), null, 0n);
    if (ret === 0 && Number(probeSz[0]) === argmaxVal) {
      targetProc = cand;
      break;
    }
    await killSubprocess(cand);
  }

  if (targetProc === null) {
    throw new Error('failed to craft a full-KERN_ARGMAX process on macOS');
  }
  const res = runGarrote('list', '--json', `pid:${targetProc.pid}`);
  expect(res.exitCode).toBe(EXIT_OK);
  expect(res.stdout).not.toContain('GARROTE_ARGMAX_ENV_CANARY');
  expect(res.stdout).not.toContain('TOPSECRET_');
  expect(res.stdout).not.toContain('XXXXX');
  const data = parseListReport(res.stdout);
  expect(data.processes).toHaveLength(1);
  expect(data.processes[0]?.cmdline).toBe('');
  await killSubprocess(targetProc);
}

beforeAll(() => {
  if (!isExecutableFile(GARROTE_BIN)) {
    throw new Error(`garrote binary not found or not executable at: ${GARROTE_BIN}`);
  }
  tmpdir = mkdtempSync(path.join(os.tmpdir(), 'garrote-e2e.'));
  const prebuiltSleeper = process.env['GARROTE_SLEEPER_BIN'];
  if (prebuiltSleeper && isExecutableFile(prebuiltSleeper)) {
    helperBin = prebuiltSleeper;
  } else {
    const ccBin = Bun.which('cc') ?? Bun.which('clang');
    if (ccBin === null) {
      throw new Error('C compiler (cc/clang) required for live E2E fixtures');
    }
    helperBin = path.join(tmpdir, 'sleeper');
    execFileSync(ccBin, ['-O0', SLEEPER_SOURCE, '-o', helperBin], { stdio: 'inherit' });
  }
  unregisterShutdown = registerShutdownCleanup(() => {
    forceKillAllTrackedSync();
    if (tmpdir) {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });
});

afterEach(async () => {
  await cleanupTracked();
});

afterAll(() => {
  unregisterShutdown?.();
  if (tmpdir) {
    rmSync(tmpdir, { recursive: true, force: true });
  }
});

describe('garrote live E2E', () => {
  test('cooperative child stops at SIGINT stage 1', async () => {
    const proc = await spawnReadyHelper('--coop', 'coop.ready');

    const res = runGarrote('--json', String(proc.pid));
    expect(res.exitCode).toBe(EXIT_OK);
    const data = parseKillReport(res.stdout);
    expect(data).toMatchObject({ version: 1, status: 'ok' });
    expect(data.results[0]).toMatchObject({
      outcome: 'killed',
      final_signal: 'SIGINT',
      stages: ['SIGINT'],
    });
    expect(await waitExit(proc)).toBe(0);
  });

  test('stubborn child skips SIGINT via SigIgn/p_sigignore and escalates to SIGKILL', async () => {
    const proc = await spawnReadyHelper('--stubborn', 'stubborn.ready');

    const res = runGarrote('--timeout', '400ms', '--json', String(proc.pid));
    expect(res.exitCode).toBe(EXIT_OK);
    const data = parseKillReport(res.stdout);
    expect(data.status).toBe('ok');
    expect(data.results[0]).toMatchObject({
      outcome: 'killed',
      final_signal: 'SIGKILL',
      stages: ['SIGTERM', 'SIGKILL'],
    });
    await waitExit(proc);
    expect(proc.signalCode).toBe('SIGKILL');
  });

  test('-s USR1 fire-and-forget delivers signal without waiting', async () => {
    const got = path.join(tmpdir, 'usr1.got');
    const proc = await spawnReadyHelper('--usr1', 'usr1.ready', [got]);

    const gp = Bun.spawn([GARROTE_BIN, '-s', 'USR1', '--json', String(proc.pid)], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    let stdout: string;
    let exitCode: number;
    try {
      exitCode = await waitExit(gp, FAST_SIGNAL_BUDGET_MS);
      stdout = await new Response(gp.stdout).text();
    } finally {
      await killSubprocess(gp);
    }

    expect(exitCode).toBe(EXIT_OK);
    const data = parseKillReport(stdout);
    expect(data.results[0]).toMatchObject({
      outcome: 'signal_sent',
      final_signal: 'SIGUSR1',
    });
    expect(await waitFile(got)).toBe('GOT_USR1');
    await expectStillRunning(proc);
  });

  test('-s STOP and CONT resolve native numbers, pause and resume a child, and bleed never injects SIGCONT', async () => {
    const proc = await spawnReadyHelper('--coop', 'stop-cont.ready');
    const pidArg = `pid:${proc.pid}`;

    for (const [shortName, canonical, nativeNum] of [
      ['STOP', 'SIGSTOP', os.constants.signals.SIGSTOP],
      ['CONT', 'SIGCONT', os.constants.signals.SIGCONT],
      ['TSTP', 'SIGTSTP', os.constants.signals.SIGTSTP],
    ] as const) {
      const byName = runGarrote('--dry-run', '-s', shortName.toLowerCase(), pidArg);
      expect(byName.exitCode).toBe(EXIT_OK);
      expect(byName.stdout).toContain(`would send ${canonical} to pid ${proc.pid}`);

      const byNum = runGarrote('--dry-run', '-s', String(nativeNum), pidArg);
      expect(byNum.exitCode).toBe(EXIT_OK);
      expect(byNum.stdout).toContain(`would send ${canonical} to pid ${proc.pid}`);
    }
    expect(isStopped(proc.pid)).toBe(false);
    await expectStillRunning(proc);

    const stopRes = runGarrote('-s', 'STOP', '--json', pidArg);
    expect(stopRes.exitCode).toBe(EXIT_OK);
    expect(parseKillReport(stopRes.stdout).results[0]).toMatchObject({
      pid: proc.pid,
      outcome: 'signal_sent',
      final_signal: 'SIGSTOP',
      stages: ['SIGSTOP'],
    });
    expect(await waitUntil(() => isStopped(proc.pid), 2000, 20)).toBe(true);

    expect(runGarrote('--dry-run', '-s', 'CONT', pidArg).exitCode).toBe(EXIT_OK);
    expect(isStopped(proc.pid)).toBe(true);

    const contRes = runGarrote('-s', 'CONT', '--json', pidArg);
    expect(contRes.exitCode).toBe(EXIT_OK);
    expect(parseKillReport(contRes.stdout).results[0]).toMatchObject({
      pid: proc.pid,
      outcome: 'signal_sent',
      final_signal: 'SIGCONT',
      stages: ['SIGCONT'],
    });
    expect(await waitUntil(() => isAlive(proc.pid) && !isStopped(proc.pid), 2000, 20)).toBe(true);

    const reStop = runGarrote('-s', 'sigstop', '--json', pidArg);
    expect(reStop.exitCode).toBe(EXIT_OK);
    expect(await waitUntil(() => isStopped(proc.pid), 2000, 20)).toBe(true);

    const bleedRes = runGarrote('--timeout', '150ms', '--json', pidArg);
    expect(bleedRes.exitCode).toBe(EXIT_OK);
    expect(parseKillReport(bleedRes.stdout).results[0]).toMatchObject({
      pid: proc.pid,
      outcome: 'killed',
      final_signal: 'SIGKILL',
      stages: ['SIGINT', 'SIGTERM', 'SIGKILL'],
    });
    await waitExit(proc);
    expect(proc.signalCode).toBe('SIGKILL');
  });

  test('forking parent without --tree kills only parent', async () => {
    const { proc, c1, c2 } = await spawnForkFixture(
      '--fork',
      'kids4.txt',
      `garrote_e2e_notree_${process.pid}`
    );

    const res = runGarrote('--timeout', '400ms', String(proc.pid));
    expect(res.exitCode).toBe(EXIT_OK);
    await waitExit(proc);
    expect(isAlive(c1)).toBe(true);
    expect(isAlive(c2)).toBe(true);
  });

  test('forking parent with --tree kills entire subtree', async () => {
    const { proc, c1, c2 } = await spawnForkFixture(
      '--fork-ignore-sigint',
      'kids5.txt',
      `garrote_e2e_tree_${process.pid}`
    );

    const res = runGarrote('--tree', '--json', '--timeout', '400ms', String(proc.pid));
    expect(res.exitCode).toBe(EXIT_OK);
    const { results } = parseKillReport(res.stdout);
    for (const pid of [c1, c2]) {
      expect(results.find(r => r.pid === pid)?.name).toBeTruthy();
    }
    await waitExit(proc);
    expect(await waitUntil(() => !isAlive(c1) && !isAlive(c2), 2000, 50)).toBe(true);
  });

  test('list --tree keeps non-listening child details for PID and port targets', async () => {
    const child = await spawnReadyHelper('--sleep-ready', 'tree-child.ready');
    const { port, servers } = await bindDualStackEphemeral();
    try {
      for (const target of [`pid:${process.pid}`, `:${port}`]) {
        const result = runGarrote('list', '--tree', '--json', target);
        expect(result.exitCode).toBe(EXIT_OK);
        const { processes } = parseListReport(result.stdout);
        const row = processes.find(p => p.pid === child.pid);
        expect(row?.name).toBeTruthy();
        expect(row?.cmdline).toContain('tree-child.ready');
      }
    } finally {
      await closeServers(servers);
    }
  });

  test('list --ancestors shows the watcher and only its matching worker', async () => {
    const portFile = path.join(tmpdir, 'worker.port');
    const worker = spawnListenFixture(portFile);
    const sibling = await spawnReadyHelper('--sleep-ready', 'sibling.ready');
    const port = await waitFile(portFile);

    for (const target of [`:${port}`, `pid:${worker.pid}`]) {
      const result = runGarrote('list', '--ancestors', '--full', target);
      expect(result.exitCode).toBe(EXIT_OK);
      const rows = result.stdout
        .trimEnd()
        .split('\n')
        .slice(1)
        .map(line => {
          const cells = line.split('|');
          return {
            pid: Number(cells[0]),
            role: cells[4]?.trim(),
            command: cells.slice(5).join('|'),
          };
        });
      expect(rows.map(row => row.pid)).not.toContain(sibling.pid);
      expect(rows.filter(row => row.role === 'match').map(row => row.pid)).toEqual([worker.pid]);
      expect(rows.at(-2)).toMatchObject({ pid: process.pid, role: 'parent' });
      expect(rows.at(-2)?.command).toContain('e2e.ts');
      expect(rows.at(-1)?.command).toContain(portFile);
    }
  });

  test('port lookup and dry run identify the listener, stopping it releases both address families', async () => {
    const portFile = path.join(tmpdir, 'port.txt');
    const proc = spawnListenFixture(portFile);
    const port = Number(await waitFile(portFile));

    const rl = runGarrote('list', '--ports', '--json');
    expect(rl.exitCode).toBe(EXIT_OK);
    const dl = parseListReport(rl.stdout);
    expect(dl).toMatchObject({ version: 1, status: 'ok' });
    const matched = dl.processes.filter(pr => pr.pid === proc.pid);
    expect(matched).toHaveLength(1);
    expect(matched[0]?.ports).toEqual([`tcp:${port}`]);

    const rpCheck = runGarrote('list', '--ports', '--json', `:${port}`);
    expect(rpCheck.exitCode).toBe(EXIT_OK);
    const dpCheck = parseListReport(rpCheck.stdout);
    expect(dpCheck.hidden_ports).toEqual([]);
    expect(dpCheck.processes.map(pr => pr.pid)).toEqual([proc.pid]);
    expect(dpCheck.processes[0]?.cmdline).toContain(portFile);

    for (const target of [`pid:${proc.pid}`, `cmd:${portFile}`]) {
      const result = runGarrote('list', '--json', target);
      expect(result.exitCode).toBe(EXIT_OK);
      const rows = parseListReport(result.stdout).processes;
      expect(rows.map(p => p.pid)).toEqual([proc.pid]);
      expect(rows[0]?.name).toBeTruthy();
      expect(rows[0]?.rss_bytes).toBeGreaterThan(0);
      expect(rows[0]?.ports).toContain(`tcp:${port}`);
      expect(rows[0]?.cmdline).toContain(portFile);
    }

    const mixed = runGarrote('list', '--json', `:${port}`, `pid:${process.pid}`);
    expect(mixed.exitCode).toBe(EXIT_OK);
    const { processes } = parseListReport(mixed.stdout);
    expect(processes.find(pr => pr.pid === proc.pid)?.cmdline).toContain(portFile);
    expect(processes.find(pr => pr.pid === process.pid)?.cmdline).toBeTruthy();

    const confirmation = runGarrote('-q', '-i', `pid:${proc.pid}`);
    expect(confirmation.exitCode).toBe(EXIT_NEEDS_CONFIRMATION);
    expect(confirmation.stderr).toContain(`tcp:${port}`);

    const rDry = runGarrote('--dry-run', '--json', `:${port}`);
    expect(rDry.exitCode).toBe(EXIT_OK);
    const dDry = parseKillReport(rDry.stdout);
    expect(dDry).toMatchObject({ status: 'dry_run', dry_run: true });
    expect(dDry.results).toHaveLength(1);
    expect(dDry.results[0]).toMatchObject({
      pid: proc.pid,
      outcome: 'would_kill',
      final_signal: null,
      stages: [],
    });
    await expectStillRunning(proc);

    const rk = runGarrote(`pid:${proc.pid}`, '--json');
    expect(rk.exitCode).toBe(EXIT_OK);
    const dk = parseKillReport(rk.stdout);
    expect(dk.status).toBe('ok');
    expect(dk.results).toHaveLength(1);
    expect(dk.results[0]?.pid).toBe(proc.pid);
    await waitExit(proc);
    expect(await canBindDualStack(port)).toBe(true);
  });

  test('ancestor guardrail blocks killing parent test runner PID', () => {
    const rg = runGarrote('--json', `pid:${process.pid}`);
    expect(rg.exitCode).toBe(EXIT_PARTIAL_ERROR);
    const dg = parseKillReport(rg.stdout);
    expect(dg.status).toBe('partial_error');
    expect(dg.results[0]?.outcome).toBe('blocked_guardrail');
  });

  test('non-TTY ambiguity detects pipe stdin/stdout, returns exit code 4, and sends 0 signals', async () => {
    const token = `garrote_e2e_ambig_${process.pid}`;
    const pa1 = await spawnReadyHelper('--sleep-ready', 'ambig1.ready', [token, '1']);
    const pa2 = await spawnReadyHelper('--sleep-ready', 'ambig2.ready', [token, '2']);

    const ra = runGarrote('--full', token);
    expect(ra.exitCode).toBe(EXIT_NEEDS_CONFIRMATION);
    expect(ra.stderr).toContain('--yes');
    await expectStillRunning(pa1);
    await expectStillRunning(pa2);
  });

  test('live Ctrl-C interrupts bleed promptly with exit code 130 and JSON report', async () => {
    const termGot = path.join(tmpdir, 'ctrlc.term');
    const proc = await spawnReadyHelper('--stubborn', 'ctrlc.ready', [termGot]);

    const gp = Bun.spawn([GARROTE_BIN, '--timeout', '4s', '--json', String(proc.pid)], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    activeChildren.push(gp);

    expect(await waitFile(termGot)).toBe('GOT_TERM');
    const t0 = performance.now();
    gp.kill('SIGINT');
    const [rc, out] = await Promise.all([waitExit(gp), new Response(gp.stdout).text()]);
    const elapsedMs = performance.now() - t0;

    expect(rc).toBe(EXIT_INTERRUPTED);
    expect(elapsedMs).toBeLessThan(INTERRUPT_BUDGET_MS);
    const report = parseKillReport(out);
    expect(report.status).toBe('interrupted');
    expect(report.results[0]).toMatchObject({
      pid: proc.pid,
      outcome: 'interrupted',
      final_signal: 'SIGTERM',
      stages: ['SIGTERM'],
    });
    await expectStillRunning(proc);
  });

  test('empty argv[0] & full-KERN_ARGMAX never leak envp and >65536-byte cmdline stays intact', async () => {
    const canaryEnv = { PATH: '/usr/bin:/bin', GARROTE_SECRET_CANARY: 'leak_check' };
    const pEmpty = spawnHelper(['--reexec-empty-argv0', 'garrote_empty_argv0_marker'], {
      env: canaryEnv,
      stdout: 'pipe',
    });
    if (pEmpty.stdout === undefined || typeof pEmpty.stdout === 'number') {
      throw new Error('expected piped stdout on empty-argv0 helper');
    }
    const line = await readLineFromStream(pEmpty.stdout);
    expect(line).toBe('ok\n');

    const rEmpty = runGarrote('list', '--json', `pid:${pEmpty.pid}`);
    expect(rEmpty.exitCode).toBe(EXIT_OK);
    expect(rEmpty.stdout).not.toContain('GARROTE_SECRET_CANARY');
    expect(rEmpty.stdout).not.toContain('leak_check');
    expect(rEmpty.stdout).not.toContain('PATH=');
    const dEmpty = parseListReport(rEmpty.stdout);
    expect(dEmpty.processes).toHaveLength(1);
    expect(dEmpty.processes[0]).toMatchObject({
      pid: pEmpty.pid,
      state: 'alive',
      cmdline: ' garrote_empty_argv0_marker',
    });

    const bigSentinel = 'GARROTE_BIGARG_TAIL_SENTINEL';
    const bigArg = `${'x'.repeat(BIG_ARG_LEN)}${bigSentinel}`;
    const bigReady = path.join(tmpdir, 'bigarg.ready');
    const pBig = await spawnReadyHelper('--sleep-ready', 'bigarg.ready', [bigArg]);

    const rBig = runGarrote('list', '--json', `pid:${pBig.pid}`);
    expect(rBig.exitCode).toBe(EXIT_OK);
    const dBig = parseListReport(rBig.stdout);
    expect(dBig.processes).toHaveLength(1);
    expect(dBig.processes[0]?.cmdline.endsWith(`--sleep-ready ${bigReady} ${bigArg}`)).toBe(true);

    if (process.platform === 'darwin') {
      await verifyDarwinFullArgmaxNoLeak();
    }
  });

  test('live unreaped zombie returns exit code 3 with outcome zombie', async () => {
    const zombiePidFile = path.join(tmpdir, 'zombie.pid');
    const parent = spawnHelper(['--zombie', zombiePidFile]);
    const zombiePid = Number(await waitFile(zombiePidFile));
    expect(await waitZombieState(zombiePid)).toBe(true);

    const rz = runGarrote('--json', `pid:${zombiePid}`);
    expect(rz.exitCode).toBe(EXIT_PARTIAL_ERROR);
    const dz = parseKillReport(rz.stdout);
    expect(dz.status).toBe('partial_error');
    expect(dz.results).toHaveLength(1);
    expect(dz.results[0]?.outcome).toBe('zombie');
    expect(dz.results[0]?.error).toContain(`ppid=${parent.pid}`);
  });

  test('live PTY Ctrl-C interrupts confirmation prompt promptly without Enter (exit 130)', async () => {
    const ptyToken = `garrote_e2e_pty_${process.pid}`;
    const pp1 = await spawnReadyHelper('--sleep-ready', 'pty1.ready', [ptyToken, '1']);
    const pp2 = await spawnReadyHelper('--sleep-ready', 'pty2.ready', [ptyToken, '2']);

    const { exitCode, sentAt, exitedAt } = await runPtyPrompt(
      ['--full', ptyToken],
      [pp1.pid, pp2.pid],
      '\u0003'
    );
    expect(exitCode).toBe(EXIT_INTERRUPTED);
    expect(exitedAt - sentAt).toBeLessThan(INTERRUPT_BUDGET_MS);
    await expectStillRunning(pp1);
    await expectStillRunning(pp2);
  }, 15_000);

  test('live PTY selection kills only the chosen candidate and leaves the other running', async () => {
    const pp1 = await spawnReadyHelper('--sleep-ready', 'ptysel1.ready');
    const pp2 = await spawnReadyHelper('--sleep-ready', 'ptysel2.ready');

    const { exitCode, output } = await runPtyPrompt(
      ['-i', '--timeout', '400ms', String(pp1.pid), String(pp2.pid)],
      [pp1.pid, pp2.pid],
      '1\r',
      5000
    );
    expect(exitCode).toBe(EXIT_OK);
    const firstRowMatch = /^\s*1\s*\|\s*(\d+)\s*\|/mu.exec(output);
    expect(firstRowMatch).not.toBeNull();
    const chosenPid = Number(firstRowMatch?.[1]);
    expect([pp1.pid, pp2.pid]).toContain(chosenPid);
    const chosen = chosenPid === pp1.pid ? pp1 : pp2;
    const survivor = chosenPid === pp1.pid ? pp2 : pp1;
    await waitExit(chosen);
    await expectStillRunning(survivor);
  }, 15_000);

  test('live PTY typed text followed by Ctrl-D or over-limit line cancels without killing any candidate', async () => {
    const ptyToken = `garrote_e2e_pty_eof_${process.pid}`;
    const pp1 = await spawnReadyHelper('--sleep-ready', 'ptyeof1.ready', [ptyToken, '1']);
    const pp2 = await spawnReadyHelper('--sleep-ready', 'ptyeof2.ready', [ptyToken, '2']);

    const { exitCode: eofExit } = await runPtyPrompt(
      ['--full', ptyToken],
      [pp1.pid, pp2.pid],
      ['a', '\u0004'],
      4000
    );
    expect(eofExit).toBe(EXIT_OK);
    await expectStillRunning(pp1);
    await expectStillRunning(pp2);

    const { exitCode: queuedEofExit } = await runPtyPrompt(
      ['--full', ptyToken],
      [pp1.pid, pp2.pid],
      'a\u0004\r',
      4000
    );
    expect(queuedEofExit).toBe(EXIT_OK);
    await expectStillRunning(pp1);
    await expectStillRunning(pp2);

    const { exitCode: longExit } = await runPtyPrompt(
      ['--full', ptyToken],
      [pp1.pid, pp2.pid],
      `a${' '.repeat(1022)}\r`,
      4000,
      '\u0003'
    );
    expect(longExit).toBe(EXIT_INTERRUPTED);
    await expectStillRunning(pp1);
    await expectStillRunning(pp2);
  }, 15_000);

  test('a --full search excludes Garrote even when its own command line matches', () => {
    const missingToken = `garrote_e2e_never_exists_${process.pid}`;
    const res = runGarrote('--dry-run', '--json', '--full', missingToken);
    expect(res.exitCode).toBe(EXIT_NOT_FOUND);
    const data = parseKillReport(res.stdout);
    expect(data.status).toBe('not_found');
    expect(data.dry_run).toBe(true);
    expect(data.skipped).toEqual([]);
    expect(data.unmatched).toEqual([missingToken]);
  });

  test('a broken pipe exits 0 and a read-only stdout exits 3', () => {
    const epipe = runCommandSync([helperBin, '--broken-pipe', GARROTE_BIN, '--version']);
    expect(epipe.exitCode).toBe(EXIT_OK);

    expectStdoutWriteError('--version');
    expectStdoutWriteError('list', '--json', 'pid:2147483647');
    expectStdoutWriteError('--json', '1');
  });

  test('a stdout write error during confirmation exits 3 without signaling matches', async () => {
    const ambigToken = `garrote_e2e_ambig_stdout_${process.pid}`;
    const ca1 = await spawnReadyHelper('--sleep-ready', 'cambig1.ready', [ambigToken, '1']);
    const ca2 = await spawnReadyHelper('--sleep-ready', 'cambig2.ready', [ambigToken, '2']);
    expectStdoutWriteError('--json', '--full', ambigToken);
    await expectStillRunning(ca1);
    await expectStillRunning(ca2);
  });

  test('udp:N finds connected IPv4 and IPv6 sockets by local port', async () => {
    for (const family of [4, 6]) {
      const ready = path.join(tmpdir, `udp${family}.port`);
      const proc = spawnHelper([`--udp${family}`, ready]);
      const target = `udp:${await waitFile(ready)}`;
      const rows = listSocketOwners(target).filter(p => p.pid === proc.pid);
      expect(rows.map(p => p.ports)).toEqual([[target]]);
      expect(listSocketOwners('--ports').some(p => p.pid === proc.pid)).toBe(false);
    }
  });

  test.each([
    ['udp:N selects both owners of a dual-stack socket once despite duplicate fds', 'udp'],
    ['--include-connected selects ESTABLISHED and CLOSE_WAIT once each, excluding peers', 'tcp'],
  ] as const)(
    '%s',
    async (_title, protocol) => {
      const ready = path.join(tmpdir, `${protocol}.owners`);
      const parent = spawnHelper(['--socket-owners', ready]);
      const [udpPort, tcpPort, ...owners] = (await waitFile(ready)).split(/\s+/u).map(Number);
      expect(owners).toHaveLength(2);
      const port = protocol === 'udp' ? udpPort : tcpPort;
      const target = `${protocol}:${port}`;
      const args = protocol === 'udp' ? [target] : ['--include-connected', `:${port}`];
      const fixturePids = new Set([parent.pid, ...owners]);
      for (const selector of ['--ports', `:${port}`]) {
        expect(listSocketOwners(selector).filter(p => fixturePids.has(p.pid))).toEqual([]);
      }
      if (protocol === 'tcp') {
        expect(runGarrote('--include-connected', '--json', `pid:${parent.pid}`).exitCode).toBe(
          EXIT_INVALID_ARGS
        );
      }

      const rows = listSocketOwners(...args).filter(p => fixturePids.has(p.pid));
      expect(rows.map(p => p.pid).toSorted((a, b) => a - b)).toEqual(
        owners.toSorted((a, b) => a - b)
      );
      for (const row of rows) {
        expect(row.ppid).toBe(parent.pid);
        expect(row.ports).toEqual([target]);
      }

      const { exitCode, output } = await runPtyPrompt(
        ['-i', ...args],
        owners,
        numbers => `${numbers.join(',')}\r`
      );
      const hidden = /^port .+, PID hidden\./mu.test(output);
      expect(exitCode).toBe(hidden ? EXIT_PARTIAL_ERROR : EXIT_OK);
      expect(await waitUntil(() => owners.every(pid => !isAlive(pid)), 2000, 50)).toBe(true);
      await expectStillRunning(parent);
    },
    15_000
  );
});
