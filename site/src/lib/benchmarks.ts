export interface SiteMeta {
  name: string;
  version: string;
  toolchain: string;
  siteUrl: string;
  repoUrl: string;
  bloodUrl: string;
  homebrewFormula: string;
  platforms: string;
}

export type BenchmarkCategoryId = 'port-discovery' | 'port-kill' | 'cold-start' | 'binary-size';

interface BenchmarkRow {
  label: string;
  rival: string | null;
  garroteValue: number;
  rivalValue: number | null;
  unit: string;
  speedup: number | null;
  stddev?: number | undefined;
  median?: number | undefined;
  min?: number | undefined;
  max?: number | undefined;
  bytes?: number | undefined;
  runs?: number | undefined;
  command?: string | undefined;
}

interface BenchmarkCategory {
  id: BenchmarkCategoryId;
  label: string;
  headline: string;
  unit: string;
  lowerIsBetter: boolean;
  garroteCommand: string;
  rivalLabel: string;
  rows: BenchmarkRow[];
}

interface BenchmarkMachine {
  os?: string | undefined;
  arch?: string | undefined;
  cpu?: string | undefined;
  date?: string | undefined;
  hyperfine?: string | undefined;
  builtByBench?: boolean | undefined;
  warmup?: number | undefined;
  runs?: number | undefined;
}

export interface BenchmarkData {
  measured: boolean;
  status: 'pending' | 'measured';
  note: string;
  machine: BenchmarkMachine | null;
  bloodVersion: string;
  garroteVersion: string;
  categories: BenchmarkCategory[];
}

interface HyperfineEntry {
  name?: unknown;
  command?: unknown;
  mean_ms?: unknown;
  median_ms?: unknown;
  min_ms?: unknown;
  max_ms?: unknown;
  stddev_ms?: unknown;
  runs?: unknown;
  bytes?: unknown;
  mb?: unknown;
}

interface RawResultsFile {
  generated_at?: unknown;
  environment?: {
    os?: unknown;
    arch?: unknown;
    cpu?: unknown;
    blood_version?: unknown;
    garrote_version?: unknown;
    hyperfine_version?: unknown;
    built_by_bench?: unknown;
    warmup?: unknown;
    runs?: unknown;
  };
  benchmarks?: {
    port_discovery?: HyperfineEntry[];
    port_kill?: HyperfineEntry[];
    cold_start?: HyperfineEntry[];
    binary_size?: HyperfineEntry[];
  };
}

function toNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function toStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}

function stripPrefix(raw: string, prefix: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith(prefix)) {
    const rest = trimmed.slice(prefix.length).trim();
    return rest.split(/\s+/u)[0] ?? rest;
  }
  return trimmed.split(/\s+/u)[0] ?? trimmed;
}

function buildTimedRows(
  entries: HyperfineEntry[] | undefined,
  defaultGarroteLabel: string
): BenchmarkRow[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const garrote = entries.find(e => toStr(e.name).toLowerCase().includes('garrote'));
  if (!garrote) return [];
  const gMean = toNum(garrote.mean_ms);
  if (gMean === null || gMean <= 0) return [];

  const rivals = entries.filter(e => e !== garrote);
  if (rivals.length === 0) {
    return [
      {
        label: toStr(garrote.name, defaultGarroteLabel),
        rival: null,
        garroteValue: gMean,
        rivalValue: null,
        unit: 'ms',
        speedup: null,
        stddev: toNum(garrote.stddev_ms) ?? undefined,
        median: toNum(garrote.median_ms) ?? undefined,
        min: toNum(garrote.min_ms) ?? undefined,
        max: toNum(garrote.max_ms) ?? undefined,
        runs: toNum(garrote.runs) ?? undefined,
        command: toStr(garrote.command) || undefined,
      },
    ];
  }

  return rivals
    .map((rival): BenchmarkRow | null => {
      const rMean = toNum(rival.mean_ms);
      if (rMean === null || rMean <= 0) return null;
      const rivalName = toStr(rival.name, 'baseline');
      return {
        label: `vs ${rivalName}`,
        rival: rivalName,
        garroteValue: gMean,
        rivalValue: rMean,
        unit: 'ms',
        speedup: rMean / gMean,
        stddev: toNum(garrote.stddev_ms) ?? undefined,
        median: toNum(garrote.median_ms) ?? undefined,
        runs: toNum(garrote.runs) ?? undefined,
      };
    })
    .filter((row): row is BenchmarkRow => row !== null);
}

function buildSizeRows(entries: HyperfineEntry[] | undefined): BenchmarkRow[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const garrote = entries.find(e => toStr(e.name).toLowerCase().includes('garrote'));
  if (!garrote) return [];
  const gBytes = toNum(garrote.bytes);
  if (gBytes === null || gBytes <= 0) return [];
  const gKb = gBytes / 1024;

  const rivals = entries.filter(e => e !== garrote);
  if (rivals.length === 0) {
    return [
      {
        label: toStr(garrote.name, 'garrote (--release, BLOOD_CPU=generic)'),
        rival: null,
        garroteValue: gKb,
        rivalValue: null,
        unit: 'KB',
        speedup: null,
        bytes: gBytes,
      },
    ];
  }

  return rivals
    .map((rival): BenchmarkRow | null => {
      const rBytes = toNum(rival.bytes);
      if (rBytes === null || rBytes <= 0) return null;
      const rKb = rBytes / 1024;
      const rivalName = toStr(rival.name, 'baseline');
      return {
        label: `vs ${rivalName}`,
        rival: rivalName,
        garroteValue: gKb,
        rivalValue: rKb,
        unit: 'KB',
        speedup: rKb / gKb,
        bytes: gBytes,
      };
    })
    .filter((row): row is BenchmarkRow => row !== null);
}

export function normalizeBenchmarks(input: unknown): BenchmarkData {
  const raw = (input !== null && typeof input === 'object' ? input : {}) as RawResultsFile;
  const env = raw.environment ?? {};
  const b = raw.benchmarks ?? {};

  const builtByBench = env.built_by_bench === true;
  const sizeRowName = toStr(b.binary_size?.[0]?.name);

  const categories: BenchmarkCategory[] = [
    {
      id: 'port-discovery',
      label: 'port discovery',
      headline:
        'Pure TCP LISTEN socket-to-PID discovery latency with zero signal delivery. Direct libproc / /proc reads vs lsof.',
      unit: 'ms',
      lowerIsBetter: true,
      garroteCommand: 'garrote list :<port>',
      rivalLabel: 'lsof -nP -i TCP:<port> -sTCP:LISTEN, lsof -i TCP:<port> -sTCP:LISTEN',
      rows: buildTimedRows(b.port_discovery, 'garrote list :<port>'),
    },
    {
      id: 'port-kill',
      label: 'port kill',
      headline:
        'Fire-and-forget TCP port kill dispatch latency (-s TERM) against guarded lsof + shell kill on an exclusively reserved server (exit and port re-bind verified per sample via --conclude).',
      unit: 'ms',
      lowerIsBetter: true,
      garroteCommand: 'garrote -s TERM :<port>',
      rivalLabel: 'lsof -nP -ti TCP:<port> -sTCP:LISTEN -> kill (verified)',
      rows: buildTimedRows(b.port_kill, 'garrote -s TERM :<port>'),
    },
    {
      id: 'cold-start',
      label: 'cold start',
      headline: 'Native Blood process startup to exit (--version). Zero VM, zero runtime boot.',
      unit: 'ms',
      lowerIsBetter: true,
      garroteCommand: 'garrote --version',
      rivalLabel: 'native release binary',
      rows: buildTimedRows(b.cold_start, 'garrote --version'),
    },
    {
      id: 'binary-size',
      label: 'binary size',
      headline: builtByBench
        ? 'Single self-contained --release executable built with BLOOD_CPU=generic (unstripped).'
        : 'Measured size of the custom binary passed to bench/run.sh.',
      unit: 'KB',
      lowerIsBetter: true,
      garroteCommand: builtByBench
        ? 'BLOOD_CPU=generic blood build garrote.main --release'
        : sizeRowName || 'custom binary',
      rivalLabel: builtByBench ? 'self-contained binary' : 'custom binary',
      rows: buildSizeRows(b.binary_size),
    },
  ];

  const measured = categories.some(cat => cat.rows.length > 0);
  const machine: BenchmarkMachine | null = measured
    ? {
        os: toStr(env.os) || undefined,
        arch: toStr(env.arch) || undefined,
        cpu: toStr(env.cpu) || undefined,
        date: toStr(raw.generated_at) || undefined,
        hyperfine: toStr(env.hyperfine_version) || undefined,
        builtByBench,
        warmup: toNum(env.warmup) ?? undefined,
        runs: toNum(env.runs) ?? undefined,
      }
    : null;

  return {
    measured,
    status: measured ? 'measured' : 'pending',
    note: 'Benchmarks pending v0.1 release run — run bench/run.sh.',
    machine,
    bloodVersion: stripPrefix(toStr(env.blood_version, '0.0.22'), 'blood'),
    garroteVersion: stripPrefix(toStr(env.garrote_version, '0.1.0'), 'garrote'),
    categories,
  };
}

export function formatMetric(value: number, unit: string): string {
  if (unit === 'KB' && value >= 1024) {
    return `${(Math.round((value / 1024) * 100) / 100).toFixed(2)} MiB`;
  }
  if (unit === 'KB') {
    return `${Math.round(value)} KiB`;
  }
  if (value >= 100) {
    return `${Math.round(value)} ${unit}`;
  }
  if (value >= 10) {
    return `${(Math.round(value * 10) / 10).toFixed(1)} ${unit}`;
  }
  return `${(Math.round(value * 100) / 100).toFixed(2)} ${unit}`;
}

export function formatMultiplier(speedup: number | null, lowerIsBetter: boolean): string {
  if (speedup === null || !Number.isFinite(speedup) || speedup <= 0) return '—';
  if (speedup >= 1) {
    const label = speedup >= 10 ? speedup.toFixed(1) : speedup.toFixed(2);
    return `${label}× ${lowerIsBetter ? 'faster' : 'higher'}`;
  }
  const slower = 1 / speedup;
  const label = slower >= 10 ? slower.toFixed(1) : slower.toFixed(2);
  return `${label}× slower`;
}
