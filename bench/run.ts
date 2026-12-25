#!/usr/bin/env bun
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import {
  accessSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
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
const ROOT_DIR = path.dirname(path.dirname(SCRIPT_PATH));

const FREE_PORT_RETRIES = 64;
const READY_POLL_STEPS = 200;
const DISCOVERY_READY_STEPS = 100;
const REBIND_PREP_STEPS = 100;
const DISCOVERY_SLEEP_MS = 300_000;
const KILL_FIXTURE_SLEEP_MS = 60_000;

interface HyperfineSummaryWallClock {
  mean: number;
  median: number;
  min: number;
  max: number;
  stddev?: number | null;
  count?: number;
}

interface HyperfineMeasurement {
  exit_code?: number;
}

interface HyperfineResultItem {
  name?: string;
  command: string;
  summary?: {
    time_wall_clock?: HyperfineSummaryWallClock;
  };
  measurements?: HyperfineMeasurement[];
  mean?: number;
  median?: number;
  min?: number;
  max?: number;
  stddev?: number | null;
  times?: number[];
  exit_codes?: number[];
}

interface BenchmarkRowOut {
  name: string;
  command: string;
  mean_ms: number;
  median_ms: number;
  min_ms: number;
  max_ms: number;
  stddev_ms: number;
  runs: number;
}

interface BenchRunConfig {
  garrotePath: string;
  garroteQuoted: string;
  bloodBin: string;
  warmup: number;
  runs: number;
  builtByBench: boolean;
  benchToken: string;
  tmpdir: string;
  outJson: string;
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

function shellQuote(arg: string): string {
  if (/^[a-zA-Z0-9_@%+=:,./-]+$/u.test(arg)) {
    return arg;
  }
  return `'${arg.replaceAll("'", "'\"'\"'")}'`;
}

function isOurFixture(pid: number, token: string): boolean {
  try {
    const out = execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.includes(token);
  } catch {
    return false;
  }
}

function killFixtureIfOurs(pid: number, token: string): void {
  if (isOurFixture(pid, token)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Fixture already exited.
    }
  }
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

async function canBindDualStack(port: number): Promise<boolean> {
  const bound: net.Server[] = [];
  try {
    const s4 = await listenServer({ host: '0.0.0.0', port, exclusive: true });
    bound.push(s4);
    const s6 = await listenServer({ host: '::', port, ipv6Only: true, exclusive: true });
    bound.push(s6);
    return true;
  } catch {
    return false;
  } finally {
    await closeServers(bound);
  }
}

async function findFreePort(exclude: ReadonlySet<number>): Promise<number> {
  for (let attempt = 0; attempt < FREE_PORT_RETRIES; attempt += 1) {
    const s4 = await listenServer({ host: '0.0.0.0', port: 0, exclusive: true });
    let port = 0;
    try {
      const addr = s4.address();
      if (addr !== null && typeof addr !== 'string') {
        ({ port } = addr);
      }
    } finally {
      await closeServers([s4]);
    }
    if (port === 0 || exclude.has(port)) {
      continue;
    }
    if (!(await canBindDualStack(port))) {
      continue;
    }
    const lsof = Bun.spawnSync(['lsof', '-nP', '-ti', `:${port}`], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
    });
    if (new TextDecoder().decode(lsof.stdout).trim() === '') {
      return port;
    }
  }
  throw new Error('failed to find exclusively free dual-stack ephemeral port');
}

async function serveDiscovery(port: number, readyFile: string): Promise<number> {
  const server = await listenServer({ host: '127.0.0.1', port, exclusive: true });
  try {
    writeFileSync(readyFile, 'ok', 'utf8');
    await sleep(DISCOVERY_SLEEP_MS);
  } finally {
    await closeServers([server]);
  }
  return 0;
}

async function serveKillFixture(port: number, readyFile: string): Promise<number> {
  const { v4Addrs, v6Addrs } = localDarwinUnicastAddrs();
  const servers: net.Server[] = [];
  try {
    const s4w = await listenServer({ host: '0.0.0.0', port, exclusive: true });
    servers.push(s4w);
    const s6w = await listenServer({ host: '::', port, ipv6Only: true, exclusive: true });
    servers.push(s6w);
    if (process.platform === 'darwin') {
      for (const host of v4Addrs) {
        servers.push(await listenServer({ host, port, exclusive: true }));
      }
      for (const host of v6Addrs) {
        servers.push(await listenServer({ host, port, ipv6Only: true, exclusive: true }));
      }
    }
    writeFileSync(readyFile, 'ok', 'utf8');
    await sleep(KILL_FIXTURE_SLEEP_MS);
  } finally {
    await closeServers(servers);
  }
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function unlinkQuiet(filePath: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // Ignore missing file.
  }
}

async function prepKillFixture(
  port: number,
  pidFile: string,
  readyFile: string,
  token: string,
  garroteBin: string
): Promise<number> {
  if (existsSync(pidFile)) {
    const oldPid = Number(readFileSync(pidFile, 'utf8').trim());
    if (Number.isInteger(oldPid) && oldPid > 0) {
      killFixtureIfOurs(oldPid, token);
    }
    unlinkQuiet(pidFile);
  }
  unlinkQuiet(readyFile);

  for (let step = 0; step < REBIND_PREP_STEPS; step += 1) {
    if (await canBindDualStack(port)) {
      break;
    }
    await sleep(10);
  }

  const child = nodeSpawn(
    process.execPath,
    [SCRIPT_PATH, '--serve-kill', String(port), readyFile, token],
    {
      detached: true,
      stdio: 'ignore',
    }
  );
  child.unref();

  const childPid = child.pid;
  if (childPid === undefined) {
    console.error(`error: failed to spawn kill fixture on port :${port}`);
    return 1;
  }
  writeFileSync(pidFile, `${childPid}\n`, 'utf8');

  let readyOk = false;
  for (let step = 0; step < READY_POLL_STEPS; step += 1) {
    if (child.exitCode !== null) {
      break;
    }
    if (existsSync(readyFile) && statSync(readyFile).size > 0) {
      readyOk = true;
      break;
    }
    await sleep(10);
  }
  if (!readyOk) {
    killFixtureIfOurs(childPid, token);
    console.error(`error: fixture failed mandatory dual-stack reservation on port :${port}`);
    return 1;
  }

  const lsofRes = Bun.spawnSync(['lsof', '-nP', '-ti', `:${port}`], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const lsofPids = [
    ...new Set(
      new TextDecoder()
        .decode(lsofRes.stdout)
        .split(/\s+/u)
        .filter(tok => /^\d+$/u.test(tok))
        .map(Number)
    ),
  ].toSorted((a, b) => a - b);

  const gRes = Bun.spawnSync([garroteBin, 'list', '--ports', '--json', `:${port}`], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  });
  let gOk = false;
  let gPids: number[] = [];
  let gHidden: unknown[] = [];
  if (gRes.exitCode === 0) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(gRes.stdout));
      if (isRecord(parsed)) {
        const procs = Array.isArray(parsed['processes']) ? parsed['processes'] : [];
        const pids = procs.flatMap(item =>
          isRecord(item) && typeof item['pid'] === 'number' ? [item['pid']] : []
        );
        gPids = [...new Set(pids)].toSorted((a, b) => a - b);
        gHidden = Array.isArray(parsed['hidden_ports']) ? parsed['hidden_ports'] : [];
        gOk = true;
      }
    } catch {
      gOk = false;
    }
  }

  const solePid = JSON.stringify([childPid]);
  if (
    JSON.stringify(lsofPids) !== solePid ||
    !gOk ||
    JSON.stringify(gPids) !== solePid ||
    gHidden.length > 0
  ) {
    killFixtureIfOurs(childPid, token);
    console.error(
      `error: refusing sample on :${port}; expected sole fixture [${childPid}], ` +
        `lsof_all=${JSON.stringify(lsofPids)}, garrote=${JSON.stringify(gPids)}, hidden=${JSON.stringify(gHidden)}`
    );
    return 1;
  }
  return 0;
}

async function concludeKillFixture(
  port: number,
  pidFile: string,
  readyFile: string,
  token: string
): Promise<number> {
  if (!existsSync(pidFile)) {
    console.error('error: missing fixture pid file during conclude verification');
    return 1;
  }

  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  let exited = false;
  const exitDeadline = performance.now() + 2000;
  while (performance.now() < exitDeadline) {
    if (!isOurFixture(pid, token)) {
      exited = true;
      break;
    }
    await sleep(5);
  }
  if (!exited) {
    killFixtureIfOurs(pid, token);
    console.error(`error: fixture pid ${pid} did not exit after kill command`);
    return 1;
  }

  let rebound = false;
  const rebindDeadline = performance.now() + 1000;
  while (performance.now() < rebindDeadline) {
    if (await canBindDualStack(port)) {
      rebound = true;
      break;
    }
    await sleep(5);
  }

  unlinkQuiet(pidFile);
  unlinkQuiet(readyFile);

  if (!rebound) {
    console.error(`error: port :${port} was not re-bindable after kill command`);
    return 1;
  }
  return 0;
}

function cleanKillFixture(pidFile: string, token: string): number {
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0) {
      killFixtureIfOurs(pid, token);
    }
    unlinkQuiet(pidFile);
  }
  return 0;
}

function cmdOut(cmd: [string, ...string[]]): string {
  try {
    return execFileSync(cmd[0], cmd.slice(1), {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

function detectHostEnv(): { cpu: string; osVer: string } {
  if (process.platform === 'darwin') {
    return {
      cpu: cmdOut(['sysctl', '-n', 'machdep.cpu.brand_string']),
      osVer: `macOS ${cmdOut(['sw_vers', '-productVersion'])}`,
    };
  }
  let cpu = 'unknown';
  try {
    for (const line of readFileSync('/proc/cpuinfo', 'utf8').split('\n')) {
      if (line.startsWith('model name')) {
        const [, value] = line.split(':', 2);
        if (value) {
          cpu = value.trim();
        }
        break;
      }
    }
  } catch {
    // Fallback to unknown CPU model.
  }
  return {
    cpu,
    osVer: `${os.type()} ${os.release()}`,
  };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseHyperfineResults(jsonPath: string): HyperfineResultItem[] {
  const parsed: unknown = JSON.parse(readFileSync(jsonPath, 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['results'])) {
    throw new Error(`unexpected hyperfine JSON payload in ${jsonPath}`);
  }
  const items: HyperfineResultItem[] = [];
  for (const raw of parsed['results']) {
    if (!isRecord(raw) || typeof raw['command'] !== 'string') {
      continue;
    }
    const summaryRaw = isRecord(raw['summary']) ? raw['summary'] : undefined;
    const twRaw =
      summaryRaw !== undefined && isRecord(summaryRaw['time_wall_clock'])
        ? summaryRaw['time_wall_clock']
        : undefined;
    const measurements: HyperfineMeasurement[] = Array.isArray(raw['measurements'])
      ? raw['measurements'].flatMap(m =>
          isRecord(m) && typeof m['exit_code'] === 'number' ? [{ exit_code: m['exit_code'] }] : [{}]
        )
      : [];
    const exitCodes: number[] = Array.isArray(raw['exit_codes'])
      ? raw['exit_codes'].filter((c): c is number => typeof c === 'number')
      : [];
    const times: number[] = Array.isArray(raw['times'])
      ? raw['times'].filter((t): t is number => typeof t === 'number')
      : [];
    const name = asString(raw['name']);
    items.push({
      command: raw['command'],
      ...(name === undefined ? {} : { name }),
      ...(twRaw === undefined
        ? {}
        : {
            summary: {
              time_wall_clock: {
                mean: asNumber(twRaw['mean']),
                median: asNumber(twRaw['median']),
                min: asNumber(twRaw['min']),
                max: asNumber(twRaw['max']),
                stddev: typeof twRaw['stddev'] === 'number' ? twRaw['stddev'] : null,
                ...(typeof twRaw['count'] === 'number' ? { count: twRaw['count'] } : {}),
              },
            },
          }),
      measurements,
      mean: asNumber(raw['mean']),
      median: asNumber(raw['median']),
      min: asNumber(raw['min']),
      max: asNumber(raw['max']),
      stddev: typeof raw['stddev'] === 'number' ? raw['stddev'] : null,
      times,
      exit_codes: exitCodes,
    });
  }
  return items;
}

function loadHyperfineRows(jsonPath: string, garroteBin: string): BenchmarkRowOut[] {
  const results = parseHyperfineResults(jsonPath);
  const rows: BenchmarkRowOut[] = [];
  for (const result of results) {
    const sanitizedCmd = result.command.replaceAll(garroteBin, './garrote');
    const tw = result.summary?.time_wall_clock;
    if (tw === undefined) {
      const bad = (result.exit_codes ?? []).filter(code => code !== 0);
      if (bad.length > 0) {
        throw new Error(
          `benchmark ${JSON.stringify(result.command)} had non-zero exit codes: ${JSON.stringify(bad.slice(0, 5))}`
        );
      }
      rows.push({
        name: result.name ?? result.command,
        command: sanitizedCmd,
        mean_ms: round3((result.mean ?? 0) * 1000),
        median_ms: round3((result.median ?? 0) * 1000),
        min_ms: round3((result.min ?? 0) * 1000),
        max_ms: round3((result.max ?? 0) * 1000),
        stddev_ms: round3((result.stddev ?? 0) * 1000),
        runs: (result.times ?? []).length,
      });
    } else {
      const meas = result.measurements ?? [];
      const bad = meas.map(m => m.exit_code ?? 0).filter(code => code !== 0);
      if (bad.length > 0) {
        throw new Error(
          `benchmark ${JSON.stringify(result.command)} had non-zero exit codes: ${JSON.stringify(bad.slice(0, 5))}`
        );
      }
      rows.push({
        name: result.name ?? result.command,
        command: sanitizedCmd,
        mean_ms: round3(tw.mean * 1000),
        median_ms: round3(tw.median * 1000),
        min_ms: round3(tw.min * 1000),
        max_ms: round3(tw.max * 1000),
        stddev_ms: round3((tw.stddev ?? 0) * 1000),
        runs: Math.trunc(tw.count ?? meas.length),
      });
    }
  }
  return rows;
}

async function runDiscoveryBench(cfg: BenchRunConfig, discPort: number): Promise<void> {
  const discReady = path.join(cfg.tmpdir, 'disc.ready');
  const discProc = Bun.spawn(
    [
      process.execPath,
      SCRIPT_PATH,
      '--serve-discovery',
      String(discPort),
      discReady,
      cfg.benchToken,
    ],
    {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    }
  );
  try {
    let readyOk = false;
    for (let step = 0; step < DISCOVERY_READY_STEPS; step += 1) {
      if (discProc.exitCode !== null) {
        break;
      }
      if (existsSync(discReady) && statSync(discReady).size > 0) {
        readyOk = true;
        break;
      }
      await sleep(20);
    }
    if (!readyOk) {
      throw new Error(`discovery fixture failed to listen on port :${discPort}`);
    }

    console.log(`==> 1/4 PORT DISCOVERY (TCP LISTEN :${discPort})`);
    execFileSync(
      'hyperfine',
      [
        '--shell=none',
        '--warmup',
        String(cfg.warmup),
        '--runs',
        String(cfg.runs),
        '--export-json',
        path.join(cfg.tmpdir, 'discovery.json'),
        '-n',
        'garrote list :<port>',
        `${cfg.garroteQuoted} list :${discPort}`,
        '-n',
        'lsof -nP -i TCP:<port> -sTCP:LISTEN',
        `lsof -nP -i TCP:${discPort} -sTCP:LISTEN`,
        '-n',
        'lsof -i TCP:<port> -sTCP:LISTEN',
        `lsof -i TCP:${discPort} -sTCP:LISTEN`,
      ],
      { stdio: 'inherit' }
    );
  } finally {
    killFixtureIfOurs(discProc.pid, cfg.benchToken);
    await Promise.race([discProc.exited, sleep(3000)]);
  }
}

function runKillBench(cfg: BenchRunConfig, killPort: number): void {
  const killPidfile = path.join(cfg.tmpdir, 'kill.pid');
  const killReadyfile = path.join(cfg.tmpdir, 'kill.ready');
  const hfEnv: NodeJS.ProcessEnv = {
    ...process.env,
    GARROTE_BENCH_BUN: process.execPath,
    GARROTE_BENCH_SCRIPT: SCRIPT_PATH,
    GARROTE_BENCH_BIN: cfg.garrotePath,
    GARROTE_BENCH_PIDFILE: killPidfile,
    GARROTE_BENCH_READYFILE: killReadyfile,
    GARROTE_BENCH_TOKEN: cfg.benchToken,
    GARROTE_BENCH_KILL_PORT: String(killPort),
  };

  const prepCmd =
    '"$GARROTE_BENCH_BUN" "$GARROTE_BENCH_SCRIPT" --prep ' +
    '"$GARROTE_BENCH_KILL_PORT" "$GARROTE_BENCH_PIDFILE" ' +
    '"$GARROTE_BENCH_READYFILE" "$GARROTE_BENCH_TOKEN" "$GARROTE_BENCH_BIN"';
  const concludeCmd =
    '"$GARROTE_BENCH_BUN" "$GARROTE_BENCH_SCRIPT" --conclude ' +
    '"$GARROTE_BENCH_KILL_PORT" "$GARROTE_BENCH_PIDFILE" ' +
    '"$GARROTE_BENCH_READYFILE" "$GARROTE_BENCH_TOKEN"';
  const cleanCmd =
    '"$GARROTE_BENCH_BUN" "$GARROTE_BENCH_SCRIPT" --clean ' +
    '"$GARROTE_BENCH_PIDFILE" "$GARROTE_BENCH_TOKEN"';

  console.log(
    `==> 2/4 PORT KILL (TCP LISTEN :${killPort}; fire-and-forget dispatch, verified exited & re-bindable per run)`
  );
  try {
    execFileSync(
      'hyperfine',
      [
        '--shell=default',
        '--warmup',
        String(cfg.warmup),
        '--runs',
        String(cfg.runs),
        '--prepare',
        prepCmd,
        '--conclude',
        concludeCmd,
        '--cleanup',
        cleanCmd,
        '--export-json',
        path.join(cfg.tmpdir, 'kill.json'),
        '-n',
        'garrote -s TERM :<port>',
        '"$GARROTE_BENCH_BIN" -s TERM ":$GARROTE_BENCH_KILL_PORT"',
        '-n',
        'lsof -nP -ti TCP:<port> -sTCP:LISTEN -> kill (verified)',
        'read -r want < "$GARROTE_BENCH_PIDFILE" && got="$(lsof -nP -ti "TCP:$GARROTE_BENCH_KILL_PORT" -sTCP:LISTEN)" && [ "$got" = "$want" ] && kill "$got"',
        '-n',
        'lsof -ti TCP:<port> -sTCP:LISTEN -> kill (verified)',
        'read -r want < "$GARROTE_BENCH_PIDFILE" && got="$(lsof -ti "TCP:$GARROTE_BENCH_KILL_PORT" -sTCP:LISTEN)" && [ "$got" = "$want" ] && kill "$got"',
      ],
      { stdio: 'inherit', env: hfEnv }
    );
  } finally {
    cleanKillFixture(killPidfile, cfg.benchToken);
  }
}

function runColdStartBench(cfg: BenchRunConfig): void {
  const coldArgs = [
    '--shell=none',
    '--warmup',
    String(cfg.warmup),
    '--runs',
    String(cfg.runs),
    '--export-json',
    path.join(cfg.tmpdir, 'cold.json'),
    '-n',
    'garrote --version',
    `${cfg.garroteQuoted} --version`,
  ];
  if (Bun.which('killport') !== null) {
    coldArgs.push('-n', 'killport --version', 'killport --version');
  }
  if (Bun.which('fkill') !== null) {
    coldArgs.push('-n', 'fkill --version', 'fkill --version');
  }
  console.log('==> 3/4 COLD START');
  execFileSync('hyperfine', coldArgs, { stdio: 'inherit' });
}

function writeResultsJson(cfg: BenchRunConfig): void {
  console.log(`==> 4/4 BINARY SIZE & writing ${cfg.outJson}`);
  mkdirSync(path.dirname(cfg.outJson), { recursive: true });
  const { cpu, osVer } = detectHostEnv();
  const binBytes = statSync(cfg.garrotePath).size;
  const sizeLabel = cfg.builtByBench
    ? 'garrote (--release, BLOOD_CPU=generic)'
    : `garrote (custom binary: ${path.basename(cfg.garrotePath)})`;

  const payload = {
    generated_at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    environment: {
      os: osVer,
      arch: os.machine(),
      cpu,
      blood_version: cmdOut([cfg.bloodBin, '--version']),
      garrote_version: cmdOut([cfg.garrotePath, '--version']),
      hyperfine_version: cmdOut(['hyperfine', '--version']),
      built_by_bench: cfg.builtByBench,
      port_kill_metric:
        'fire-and-forget signal dispatch latency (fixture exit and port re-bind verified per run via --conclude)',
      warmup: cfg.warmup,
      runs: cfg.runs,
    },
    benchmarks: {
      port_discovery: loadHyperfineRows(path.join(cfg.tmpdir, 'discovery.json'), cfg.garrotePath),
      port_kill: loadHyperfineRows(path.join(cfg.tmpdir, 'kill.json'), cfg.garrotePath),
      cold_start: loadHyperfineRows(path.join(cfg.tmpdir, 'cold.json'), cfg.garrotePath),
      binary_size: [
        {
          name: sizeLabel,
          bytes: binBytes,
          mb: round3(binBytes / (1024 * 1024)),
        },
      ],
    },
  };

  const rendered = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(cfg.outJson, rendered, 'utf8');
  process.stdout.write(rendered);

  const siteDataDir = path.join(ROOT_DIR, 'site', 'src', 'data');
  if (process.env['GARROTE_BENCH_NO_SYNC'] !== '1' && existsSync(siteDataDir)) {
    copyFileSync(cfg.outJson, path.join(siteDataDir, 'benchmarks.json'));
    console.log(`Synced ${cfg.outJson} -> site/src/data/benchmarks.json`);
  }
}

async function runBenchmarks(binaryArg?: string): Promise<number> {
  if (Bun.which('hyperfine') === null) {
    console.error('error: hyperfine is required to run benchmarks');
    return 1;
  }

  const bloodBin =
    process.env['BLOOD_BIN'] ??
    Bun.which('blood') ??
    path.join(os.homedir(), '.blood', 'bin', 'blood');
  let garrotePath = binaryArg ? path.resolve(binaryArg) : path.join(ROOT_DIR, 'garrote');

  let builtByBench = false;
  if (!isExecutableFile(garrotePath)) {
    console.log('Building release binary with BLOOD_CPU=generic...');
    execFileSync(bloodBin, ['build', 'garrote.main', '--release', '-o', garrotePath], {
      cwd: ROOT_DIR,
      env: { ...process.env, BLOOD_CPU: 'generic' },
      stdio: 'inherit',
    });
    builtByBench = true;
  }
  garrotePath = path.resolve(garrotePath);

  const discPort = await findFreePort(new Set());
  const killPort = await findFreePort(new Set([discPort]));
  const tmpdir = mkdtempSync(path.join(os.tmpdir(), 'garrote-bench.'));
  try {
    const cfg: BenchRunConfig = {
      garrotePath,
      garroteQuoted: shellQuote(garrotePath),
      bloodBin,
      warmup: Number(process.env['GARROTE_BENCH_WARMUP'] ?? '5'),
      runs: Number(process.env['GARROTE_BENCH_RUNS'] ?? '50'),
      builtByBench,
      benchToken: `garrote_bench_fixture_${process.pid}`,
      tmpdir,
      outJson: process.env['GARROTE_BENCH_OUT'] ?? path.join(ROOT_DIR, 'bench', 'results.json'),
    };
    await runDiscoveryBench(cfg, discPort);
    runKillBench(cfg, killPort);
    runColdStartBench(cfg);
    writeResultsJson(cfg);
  } finally {
    rmSync(tmpdir, { recursive: true, force: true });
  }
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, a1, a2, a3, a4, a5] = argv;
  if (cmd === '--serve-discovery' && a1 && a2) {
    return await serveDiscovery(Number(a1), a2);
  }
  if (cmd === '--serve-kill' && a1 && a2) {
    return await serveKillFixture(Number(a1), a2);
  }
  if (cmd === '--prep' && a1 && a2 && a3 && a4 && a5) {
    return await prepKillFixture(Number(a1), a2, a3, a4, a5);
  }
  if (cmd === '--conclude' && a1 && a2 && a3 && a4) {
    return await concludeKillFixture(Number(a1), a2, a3, a4);
  }
  if (cmd === '--clean' && a1 && a2) {
    return cleanKillFixture(a1, a2);
  }
  return await runBenchmarks(cmd);
}

process.exit(await main(process.argv.slice(2)));
