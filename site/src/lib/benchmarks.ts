type BenchmarkCategoryId = 'port-discovery' | 'cold-start' | 'binary-size';
export type BenchmarkUnit = 'ms' | 'bytes';

export interface ComparisonRow {
  rival: string;
  garroteValue: number;
  rivalValue: number;
  speedup: number;
}

type BenchmarkPayload =
  | { kind: 'comparison'; unit: BenchmarkUnit; rows: readonly ComparisonRow[] }
  | {
      kind: 'timed';
      label: string;
      meanMs: number;
      stddevMs?: number | undefined;
      medianMs?: number | undefined;
      minMs?: number | undefined;
      maxMs?: number | undefined;
      runs?: number | undefined;
    }
  | { kind: 'size'; label: string; bytes: number }
  | { kind: 'pending' };

export interface BenchmarkCategory {
  id: BenchmarkCategoryId;
  label: string;
  headline: string;
  payload: BenchmarkPayload;
}

interface BenchmarkMachine {
  os?: string | undefined;
  arch?: string | undefined;
  cpu?: string | undefined;
  hyperfine?: string | undefined;
  builtByBench?: boolean | undefined;
  warmup?: number | undefined;
  runs?: number | undefined;
}

export interface BenchmarkData {
  measured: boolean;
  note: string;
  machine: BenchmarkMachine | null;
  bloodVersion: string | null;
  garroteVersion: string | null;
  categories: BenchmarkCategory[];
}

interface BenchmarkVersionDefaults {
  toolchain: string;
  version: string;
}

interface ExtractedSeries {
  garrote: Record<string, unknown>;
  garroteValue: number;
  label: string;
  rows: ComparisonRow[];
  sharedRuns: number | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toPosNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function toNonNegNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function toPosInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

function toNonNegInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function toStr(v: unknown, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function toKnownStr(v: unknown): string | undefined {
  const value = toStr(v);
  return value && value.toLowerCase() !== 'unknown' ? value : undefined;
}

function toVersionStr(value: unknown, prefix: string): string | null {
  const [first, second] = toStr(value).split(/\s+/u);
  return toKnownStr(first?.toLowerCase() === prefix ? second : first) ?? null;
}

function toRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(item => isRecord(item)) : [];
}

function extractSeries(
  entries: unknown,
  metricKey: 'mean_ms' | 'bytes',
  environmentRuns?: number
): ExtractedSeries | null {
  const items = toRecords(entries);
  const garrote = items.find(e => toStr(e['name']).toLowerCase().includes('garrote'));
  if (!garrote) return null;
  const garroteValue = toPosNum(garrote[metricKey]);
  if (garroteValue === null) return null;

  let sharedRuns = toPosInt(garrote['runs']) ?? environmentRuns;
  const rows: ComparisonRow[] = [];
  for (const rival of items) {
    if (rival === garrote) continue;
    const rivalValue = toPosNum(rival[metricKey]);
    if (rivalValue === null) continue;
    const speedup = rivalValue / garroteValue;
    if (!Number.isFinite(speedup) || speedup <= 0) continue;
    const rivalRuns = toPosInt(rival['runs']);
    if (rivalRuns !== null && rivalRuns !== sharedRuns) sharedRuns = undefined;
    rows.push({
      rival: toStr(rival['name'], 'baseline'),
      garroteValue,
      rivalValue,
      speedup,
    });
  }

  return {
    garrote,
    garroteValue,
    label: toStr(garrote['name']),
    rows,
    sharedRuns,
  };
}

function buildTimedPayload(series: ExtractedSeries | null): BenchmarkPayload {
  if (!series) return { kind: 'pending' };
  if (series.rows.length > 0) {
    return { kind: 'comparison', unit: 'ms', rows: series.rows };
  }
  const { garrote, garroteValue, label } = series;
  return {
    kind: 'timed',
    label,
    meanMs: garroteValue,
    stddevMs: toNonNegNum(garrote['stddev_ms']) ?? undefined,
    medianMs: toPosNum(garrote['median_ms']) ?? undefined,
    minMs: toPosNum(garrote['min_ms']) ?? undefined,
    maxMs: toPosNum(garrote['max_ms']) ?? undefined,
    runs: series.sharedRuns,
  };
}

function buildSizePayload(entries: unknown): BenchmarkPayload {
  const series = extractSeries(entries, 'bytes');
  if (!series) return { kind: 'pending' };
  if (series.rows.length > 0) {
    return { kind: 'comparison', unit: 'bytes', rows: series.rows };
  }
  return {
    kind: 'size',
    label: series.label,
    bytes: series.garroteValue,
  };
}

export function normalizeBenchmarks(
  input: unknown,
  defaults: BenchmarkVersionDefaults
): BenchmarkData {
  const raw = isRecord(input) ? input : {};
  const env = isRecord(raw['environment']) ? raw['environment'] : {};
  const b = isRecord(raw['benchmarks']) ? raw['benchmarks'] : {};

  const builtByBench =
    typeof env['built_by_bench'] === 'boolean' ? env['built_by_bench'] : undefined;
  const environmentRuns = toPosInt(env['runs']) ?? undefined;
  const portDiscovery = extractSeries(b['port_discovery'], 'mean_ms', environmentRuns);
  const coldStart = extractSeries(b['cold_start'], 'mean_ms', environmentRuns);
  const timedSeries = [portDiscovery, coldStart].filter(series => series !== null);
  const candidateRuns = environmentRuns ?? timedSeries[0]?.sharedRuns;

  const categories: BenchmarkCategory[] = [
    {
      id: 'port-discovery',
      label: 'port discovery',
      headline: 'Mean time to find the PID listening on a TCP port with garrote list and lsof.',
      payload: buildTimedPayload(portDiscovery),
    },
    {
      id: 'cold-start',
      label: 'startup time',
      headline: 'Time to run garrote --version.',
      payload: buildTimedPayload(coldStart),
    },
    {
      id: 'binary-size',
      label: 'binary size',
      headline:
        builtByBench === false
          ? 'Custom binary passed to bench/run.ts.'
          : builtByBench === true
            ? 'Standalone release binary.'
            : 'Measured binary.',
      payload: buildSizePayload(b['binary_size']),
    },
  ];

  const measured = categories.some(cat => cat.payload.kind !== 'pending');
  const machine: BenchmarkMachine | null = measured
    ? {
        os: toKnownStr(env['os']),
        arch: toKnownStr(env['arch']),
        cpu: toKnownStr(env['cpu']),
        hyperfine: toKnownStr(env['hyperfine_version']),
        builtByBench,
        warmup: toNonNegInt(env['warmup']) ?? undefined,
        runs: timedSeries.every(series => series.sharedRuns === candidateRuns)
          ? candidateRuns
          : undefined,
      }
    : null;

  return {
    measured,
    note: `No v${defaults.version} measurements yet. Run bench/run.ts to generate them.`,
    machine,
    bloodVersion: measured ? toVersionStr(env['blood_version'], 'blood') : defaults.toolchain,
    garroteVersion: measured ? toVersionStr(env['garrote_version'], 'garrote') : defaults.version,
    categories,
  };
}

export function formatHyperfineSummary(machine: BenchmarkMachine | null): string {
  const tool = machine?.hyperfine ?? 'hyperfine';
  const flags: string[] = [];
  if (machine?.warmup !== undefined) flags.push(`--warmup ${machine.warmup}`);
  if (machine?.runs !== undefined) flags.push(`--runs ${machine.runs}`);
  return flags.length > 0 ? `${tool} (${flags.join(' ')})` : tool;
}

export function formatBuildLabel(machine: BenchmarkMachine | null): string {
  if (machine?.builtByBench === true) return 'make build-blood';
  if (machine?.builtByBench === false) return 'custom binary';
  return 'unknown';
}

export function formatBytesCount(bytes: number): string {
  return bytes.toLocaleString('en-US');
}

export function formatMachineTarget(
  machine: BenchmarkMachine | null,
  includeArch = false
): string | null {
  if (!machine?.os) return null;
  return includeArch && machine.arch ? `${machine.os} (${machine.arch})` : machine.os;
}

export function formatMachineSummary(benchmarks: BenchmarkData, includeArch = false): string {
  const m = benchmarks.machine;
  return [
    benchmarks.garroteVersion ? `garrote v${benchmarks.garroteVersion}` : null,
    m?.builtByBench === true ? 'local build' : null,
    benchmarks.bloodVersion ? `Blood v${benchmarks.bloodVersion}` : null,
    m?.cpu ?? null,
    formatMachineTarget(m, includeArch),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

export function formatMetric(value: number, unit: BenchmarkUnit): string {
  if (unit === 'bytes') {
    const kib = value / 1024;
    if (kib >= 1024) {
      return `${(Math.round((kib / 1024) * 100) / 100).toFixed(2)} MiB`;
    }
    return `${Math.round(kib)} KiB`;
  }
  if (value >= 100) {
    return `${Math.round(value)} ms`;
  }
  if (value >= 10) {
    return `${(Math.round(value * 10) / 10).toFixed(1)} ms`;
  }
  return `${(Math.round(value * 100) / 100).toFixed(2)} ms`;
}

export function formatMultiplier(speedup: number, unit: BenchmarkUnit): string {
  const better = speedup >= 1;
  const ratio = better ? speedup : 1 / speedup;
  const label = ratio.toFixed(ratio >= 10 ? 1 : 2);
  if (label === '1.00') return 'equal';
  const word = unit === 'bytes' ? (better ? 'smaller' : 'larger') : better ? 'faster' : 'slower';
  return `${label}× ${word}`;
}

function escapeMarkdownTableCell(value: string): string {
  return value.replaceAll('|', '\\|');
}

function sentenceCase(label: string): string {
  return `${label.slice(0, 1).toUpperCase()}${label.slice(1)}`;
}

function renderBenchmarkProvenance(data: BenchmarkData): string {
  const m = data.machine;
  if (!m) return '';
  const parts = [
    formatMachineSummary(data, true),
    m.hyperfine ? formatHyperfineSummary(m) : undefined,
    m.builtByBench === undefined ? undefined : `\`${formatBuildLabel(m)}\``,
  ].filter(Boolean);
  return parts.length > 0 ? `Measured: ${parts.join(' · ')}.` : '';
}

function renderCategoryMarkdown(cat: BenchmarkCategory): string | null {
  const heading = `### ${sentenceCase(cat.label)}`;
  switch (cat.payload.kind) {
    case 'pending': {
      return null;
    }
    case 'comparison': {
      const { unit, rows } = cat.payload;
      const metricLabel = unit === 'bytes' ? 'Baseline size' : 'Baseline time';
      const ratioLabel = unit === 'bytes' ? 'Ratio' : 'Speedup';
      return [
        heading,
        '',
        cat.headline,
        '',
        `| Baseline | garrote | ${metricLabel} | ${ratioLabel} |`,
        `| --- | --- | --- | --- |`,
        ...rows.map(
          row =>
            `| \`${escapeMarkdownTableCell(row.rival)}\` | ${formatMetric(row.garroteValue, unit)} | ${formatMetric(row.rivalValue, unit)} | ${formatMultiplier(row.speedup, unit)} |`
        ),
      ].join('\n');
    }
    case 'timed': {
      const { label, meanMs, stddevMs, medianMs } = cat.payload;
      const parts = [`${formatMetric(meanMs, 'ms')} mean`];
      if (stddevMs !== undefined) parts.push(`± ${stddevMs.toFixed(2)} ms`);
      const head = parts.join(' ');
      const detail =
        medianMs === undefined ? head : `${head}, ${formatMetric(medianMs, 'ms')} median`;
      return [heading, '', cat.headline, '', `- \`${label}\`: **${detail}**`].join('\n');
    }
    case 'size': {
      const { label, bytes } = cat.payload;
      const detail = `${formatMetric(bytes, 'bytes')} (${formatBytesCount(bytes)} bytes)`;
      return [heading, '', cat.headline, '', `- \`${label}\`: **${detail}**`].join('\n');
    }
  }
}

export function renderBenchmarksMarkdown(data: BenchmarkData, benchUrl: string): string {
  if (!data.measured) {
    return `${data.note}\n\nBenchmark scripts: [bench/](${benchUrl})`;
  }
  const provenance = renderBenchmarkProvenance(data);
  const sections = data.categories
    .map(renderCategoryMarkdown)
    .filter((section): section is string => section !== null);
  return [...(provenance ? [provenance] : []), ...sections].join('\n\n');
}
