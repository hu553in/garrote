#!/usr/bin/env bun
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  closeServers,
  isExecutableFile,
  isRecord,
  listenServer,
  registerShutdownCleanup,
  runCommandSync,
} from '../scripts/proc-helpers';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DEFAULT_OUT_JSON = path.join(ROOT_DIR, 'bench', 'results.json');

interface BenchmarkRowOut {
  name: string;
  command: string;
  mean_ms: number;
  median_ms?: number | undefined;
  min_ms?: number | undefined;
  max_ms?: number | undefined;
  stddev_ms?: number | undefined;
  runs: number;
}

interface BenchRunConfig {
  garrotePath: string;
  garroteQuoted: string;
  garroteSha256: string;
  garroteVersion: string;
  bloodBin: string;
  warmup: number;
  runs: number;
  builtByBench: boolean;
  tmpdir: string;
  outJson: string;
}

function shellQuote(arg: string): string {
  if (/^[a-zA-Z0-9_@%+=:,./-]+$/u.test(arg)) {
    return arg;
  }
  return `'${arg.replaceAll("'", "'\"'\"'")}'`;
}

function readCount(name: string, fallback: number, min: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const num = Number(raw);
  if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(num) || num < min) {
    throw new Error(`invalid ${name}: ${JSON.stringify(raw)}`);
  }
  return num;
}

function asPositiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function asNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function cmdOut(cmd: [string, ...string[]]): string {
  try {
    return execFileSync(cmd[0], cmd.slice(1), {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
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
  return { cpu: os.cpus()[0]?.model ?? 'unknown', osVer: `${os.type()} ${os.release()}` };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function extractHyperfineEntry(raw: Record<string, unknown>): {
  stats: Record<string, unknown>;
  exitCodes: unknown[];
  runs: number;
} {
  const summaryRaw = isRecord(raw['summary']) ? raw['summary'] : undefined;
  const tw =
    summaryRaw !== undefined && isRecord(summaryRaw['time_wall_clock'])
      ? summaryRaw['time_wall_clock']
      : undefined;

  if (tw !== undefined) {
    const measurements = Array.isArray(raw['measurements']) ? raw['measurements'] : [];
    const exitCodes = measurements.map(m => (isRecord(m) ? m['exit_code'] : undefined));
    const countRaw = tw['count'];
    const runs =
      countRaw === undefined
        ? measurements.length
        : typeof countRaw === 'number' && Number.isSafeInteger(countRaw)
          ? countRaw
          : -1;
    return { stats: tw, exitCodes, runs };
  }

  const exitCodes = Array.isArray(raw['exit_codes']) ? raw['exit_codes'] : [];
  const runs = Array.isArray(raw['times']) ? raw['times'].length : 0;
  return { stats: raw, exitCodes, runs };
}

function loadHyperfineRows(
  jsonPath: string,
  garroteBin: string,
  expectedRuns: number
): BenchmarkRowOut[] {
  const parsed: unknown = JSON.parse(readFileSync(jsonPath, 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['results'])) {
    throw new Error(`unexpected hyperfine JSON payload in ${jsonPath}`);
  }
  const garroteQuoted = shellQuote(garroteBin);
  const rows: BenchmarkRowOut[] = [];
  for (const raw of parsed['results']) {
    if (!isRecord(raw) || typeof raw['command'] !== 'string') {
      throw new Error(`malformed hyperfine result row in ${jsonPath}`);
    }
    const command = raw['command'];
    const { stats, exitCodes, runs } = extractHyperfineEntry(raw);
    const bad = exitCodes.filter(code => code !== 0);
    if (bad.length > 0) {
      throw new Error(
        `benchmark ${JSON.stringify(command)} had non-zero or invalid exit codes: ${JSON.stringify(bad.slice(0, 5))}`
      );
    }
    if (runs !== expectedRuns || exitCodes.length !== expectedRuns) {
      throw new Error(
        `benchmark ${JSON.stringify(command)} recorded ${runs} runs and ${exitCodes.length} exit codes (expected ${expectedRuns})`
      );
    }
    const meanSec = asPositiveNumber(stats['mean']);
    if (meanSec === null || !Number.isSafeInteger(runs) || runs <= 0) {
      throw new Error(`invalid hyperfine statistics for ${JSON.stringify(command)} in ${jsonPath}`);
    }
    const medianSec = asPositiveNumber(stats['median']);
    const minSec = asPositiveNumber(stats['min']);
    const maxSec = asPositiveNumber(stats['max']);
    const stddevSec = asNonNegativeNumber(stats['stddev']);
    const sanitizedCommand = command
      .replaceAll(garroteQuoted, './garrote')
      .replaceAll(garroteBin, './garrote');
    const row: BenchmarkRowOut = {
      name: typeof raw['name'] === 'string' ? raw['name'] : sanitizedCommand,
      command: sanitizedCommand,
      mean_ms: round3(meanSec * 1000),
      runs,
    };
    if (medianSec !== null) row.median_ms = round3(medianSec * 1000);
    if (minSec !== null) row.min_ms = round3(minSec * 1000);
    if (maxSec !== null) row.max_ms = round3(maxSec * 1000);
    if (stddevSec !== null) row.stddev_ms = round3(stddevSec * 1000);
    rows.push(row);
  }
  if (rows.length === 0) {
    throw new Error(`no hyperfine results found in ${jsonPath}`);
  }
  return rows;
}

async function measure(cfg: BenchRunConfig): Promise<void> {
  let active: Bun.Subprocess<'inherit', 'inherit', 'inherit'> | null = null;
  const unregister = registerShutdownCleanup(() => {
    if (active !== null && active.exitCode === null) active.kill('SIGTERM');
    rmSync(cfg.tmpdir, { recursive: true, force: true });
  });

  async function runHyperfine(exportName: string, args: string[]): Promise<void> {
    const proc = Bun.spawn(
      [
        'hyperfine',
        '--shell=none',
        '--warmup',
        String(cfg.warmup),
        '--runs',
        String(cfg.runs),
        '--export-json',
        path.join(cfg.tmpdir, exportName),
        ...args,
      ],
      { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }
    );
    active = proc;
    const exitCode = await proc.exited;
    active = null;
    if (exitCode !== 0) throw new Error(`hyperfine exited with code ${exitCode}`);
  }
  try {
    const listener = await listenServer({ host: '127.0.0.1', port: 0, exclusive: true });
    try {
      const addr = listener.address();
      if (addr === null || typeof addr === 'string')
        throw new Error('missing TCP listener address');
      const target = `:${addr.port}`;

      const result: unknown = JSON.parse(
        execFileSync(cfg.garrotePath, ['list', '--json', target], { encoding: 'utf8' })
      );
      if (
        !isRecord(result) ||
        result['status'] !== 'ok' ||
        !Array.isArray(result['processes']) ||
        result['processes'].length !== 1 ||
        !isRecord(result['processes'][0]) ||
        result['processes'][0]['pid'] !== process.pid
      ) {
        throw new Error(`Garrote could not identify the benchmark listener on ${target}`);
      }
      const lsof = runCommandSync(['lsof', '-nP', '-ti', `TCP${target}`, '-sTCP:LISTEN']);
      if (lsof.exitCode !== 0 || lsof.stdout.trim() !== String(process.pid)) {
        throw new Error(`lsof could not identify the benchmark listener on ${target}`);
      }
      console.log(`==> 1/3 PORT DISCOVERY (TCP LISTEN ${target})`);
      await runHyperfine('discovery.json', [
        '-n',
        'garrote list :<port>',
        `${cfg.garroteQuoted} list ${target}`,
        '-n',
        'lsof -nP -i TCP:<port> -sTCP:LISTEN',
        `lsof -nP -i TCP${target} -sTCP:LISTEN`,
        '-n',
        'lsof -i TCP:<port> -sTCP:LISTEN',
        `lsof -i TCP${target} -sTCP:LISTEN`,
      ]);
    } finally {
      await closeServers([listener]);
    }
    const coldArgs = ['-n', 'garrote --version', `${cfg.garroteQuoted} --version`];
    for (const tool of ['killport', 'fkill']) {
      if (Bun.which(tool) !== null) coldArgs.push('-n', `${tool} --version`, `${tool} --version`);
    }
    console.log('==> 2/3 STARTUP TIME');
    await runHyperfine('cold.json', coldArgs);
  } finally {
    unregister();
  }
}

function writeResultsJson(cfg: BenchRunConfig): void {
  console.log(`==> 3/3 BINARY SIZE & writing ${cfg.outJson}`);
  const { cpu, osVer } = detectHostEnv();
  const binBuffer = readFileSync(cfg.garrotePath);
  const currentSha256 = Bun.SHA256.hash(binBuffer, 'hex');
  if (currentSha256 !== cfg.garroteSha256) {
    throw new Error(
      `garrote binary changed during benchmark run (${cfg.garrotePath}): expected sha256 ${cfg.garroteSha256}, got ${currentSha256}`
    );
  }
  const binBytes = binBuffer.byteLength;
  mkdirSync(path.dirname(cfg.outJson), { recursive: true });
  const sizeLabel = cfg.builtByBench
    ? 'garrote'
    : `garrote (custom binary: ${path.basename(cfg.garrotePath)})`;

  const payload = {
    generated_at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    environment: {
      os: osVer,
      arch: os.machine(),
      cpu,
      ...(cfg.builtByBench ? { blood_version: cmdOut([cfg.bloodBin, '--version']) } : {}),
      garrote_version: cfg.garroteVersion,
      hyperfine_version: cmdOut(['hyperfine', '--version']),
      built_by_bench: cfg.builtByBench,
      warmup: cfg.warmup,
      runs: cfg.runs,
    },
    benchmarks: {
      port_discovery: loadHyperfineRows(
        path.join(cfg.tmpdir, 'discovery.json'),
        cfg.garrotePath,
        cfg.runs
      ),
      cold_start: loadHyperfineRows(path.join(cfg.tmpdir, 'cold.json'), cfg.garrotePath, cfg.runs),
      binary_size: [
        {
          name: sizeLabel,
          bytes: binBytes,
          mb: round3(binBytes / (1024 * 1024)),
          sha256: currentSha256,
        },
      ],
    },
  };

  const rendered = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(cfg.outJson, rendered, 'utf8');
  process.stdout.write(rendered);

  const syncScript = path.join(ROOT_DIR, 'site', 'scripts', 'sync-data.ts');
  if (
    process.env['GARROTE_BENCH_NO_SYNC'] !== '1' &&
    path.resolve(cfg.outJson) === DEFAULT_OUT_JSON &&
    existsSync(syncScript)
  ) {
    execFileSync(process.execPath, [syncScript], { cwd: ROOT_DIR, stdio: 'inherit' });
    console.log(`Synced ${cfg.outJson} -> site/src/data/benchmarks.json`);
  }
}

async function runBenchmarks(binaryArg?: string): Promise<number> {
  if (Bun.which('hyperfine') === null) {
    console.error('error: hyperfine is required to run benchmarks');
    return 1;
  }
  if (Bun.which('lsof') === null) {
    console.error('error: lsof is required as the benchmark baseline');
    return 1;
  }

  const warmup = readCount('GARROTE_BENCH_WARMUP', 5, 0);
  const runs = readCount('GARROTE_BENCH_RUNS', 1000, 1);

  const rawBlood =
    process.env['BLOOD'] ?? Bun.which('blood') ?? path.join(os.homedir(), '.blood', 'bin', 'blood');
  const bloodBin = rawBlood.includes(path.sep) ? path.resolve(rawBlood) : rawBlood;
  const garrotePath =
    binaryArg === undefined ? path.join(ROOT_DIR, 'garrote') : path.resolve(binaryArg);

  if (binaryArg === undefined) {
    if (Bun.which('make') === null) {
      console.error('error: make is required to build the benchmark binary');
      return 1;
    }
    console.log('Building fresh release binary via make build-blood...');
    execFileSync('make', ['build-blood', `BLOOD=${bloodBin}`], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
  } else if (binaryArg.length === 0 || !isExecutableFile(garrotePath)) {
    console.error(`error: custom binary not found or not executable: ${binaryArg}`);
    return 1;
  }

  const tmpdir = mkdtempSync(path.join(os.tmpdir(), 'garrote-bench.'));
  try {
    const cfg: BenchRunConfig = {
      garrotePath,
      garroteQuoted: shellQuote(garrotePath),
      garroteSha256: Bun.SHA256.hash(readFileSync(garrotePath), 'hex'),
      garroteVersion: cmdOut([garrotePath, '--version']),
      bloodBin,
      warmup,
      runs,
      builtByBench: binaryArg === undefined,
      tmpdir,
      outJson: process.env['GARROTE_BENCH_OUT'] ?? DEFAULT_OUT_JSON,
    };
    await measure(cfg);
    writeResultsJson(cfg);
  } finally {
    rmSync(tmpdir, { recursive: true, force: true });
  }
  return 0;
}

const args = process.argv.slice(2);
if (args.length > 1 || args[0]?.startsWith('-') === true) {
  console.error('usage: bun bench/run.ts [garrote-binary]');
  process.exit(2);
}

process.exit(await runBenchmarks(args[0]));
