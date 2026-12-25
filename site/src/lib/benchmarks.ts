export interface SiteMeta {
  name: string
  version: string
  toolchain: string
  siteUrl: string
  repoUrl: string
  bloodUrl: string
  homebrewFormula: string
  platforms: string
}

export type BenchmarkCategoryId =
  | 'port-discovery'
  | 'port-kill'
  | 'cold-start'
  | 'binary-size'

export interface BenchmarkRow {
  label: string
  rival: string
  garroteValue: number
  rivalValue: number
  unit: string
  speedup: number
  note?: string
}

export interface BenchmarkCategory {
  id: BenchmarkCategoryId
  label: string
  headline: string
  unit: string
  lowerIsBetter: boolean
  garroteCommand: string
  rivalLabel: string
  rows: BenchmarkRow[]
}

export interface BenchmarkMachine {
  os?: string
  cpu?: string
  kernel?: string
  date?: string
}

export interface BenchmarkData {
  measured: boolean
  status: 'pending' | 'measured'
  note: string
  machine: BenchmarkMachine | null
  bloodVersion: string
  garroteVersion: string
  categories: BenchmarkCategory[]
}

interface RawRow {
  label?: unknown
  rival?: unknown
  garroteValue?: unknown
  garrote_value?: unknown
  garrote_ms?: unknown
  garrote_kb?: unknown
  rivalValue?: unknown
  rival_value?: unknown
  rival_ms?: unknown
  rival_kb?: unknown
  unit?: unknown
  speedup?: unknown
  note?: unknown
}

interface RawCategory {
  id?: unknown
  label?: unknown
  headline?: unknown
  unit?: unknown
  lower_is_better?: unknown
  lowerIsBetter?: unknown
  garrote_command?: unknown
  garroteCommand?: unknown
  rival_label?: unknown
  rivalLabel?: unknown
  rows?: unknown
}

interface RawBenchmarks {
  measured?: unknown
  status?: unknown
  note?: unknown
  machine?: unknown
  blood_version?: unknown
  bloodVersion?: unknown
  garrote_version?: unknown
  garroteVersion?: unknown
  categories?: unknown
}

function toNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function toStringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

function normalizeRow(raw: RawRow, defaultUnit: string): BenchmarkRow | null {
  const garroteValue =
    toNumber(raw.garroteValue) ??
    toNumber(raw.garrote_value) ??
    toNumber(raw.garrote_ms) ??
    toNumber(raw.garrote_kb)
  const rivalValue =
    toNumber(raw.rivalValue) ??
    toNumber(raw.rival_value) ??
    toNumber(raw.rival_ms) ??
    toNumber(raw.rival_kb)

  if (garroteValue === null || rivalValue === null || garroteValue <= 0) {
    return null
  }

  const computedSpeedup = rivalValue / garroteValue
  const speedup = toNumber(raw.speedup) ?? computedSpeedup

  return {
    label: toStringOr(raw.label, 'workload'),
    rival: toStringOr(raw.rival, 'baseline'),
    garroteValue,
    rivalValue,
    unit: toStringOr(raw.unit, defaultUnit),
    speedup,
    note: typeof raw.note === 'string' ? raw.note : undefined,
  }
}

export function normalizeBenchmarks(input: unknown): BenchmarkData {
  const raw = (input && typeof input === 'object' ? input : {}) as RawBenchmarks
  const rawCategories = Array.isArray(raw.categories)
    ? (raw.categories as RawCategory[])
    : []

  const categories: BenchmarkCategory[] = rawCategories.map((cat) => {
    const unit = toStringOr(cat.unit, 'ms')
    const rawRows = Array.isArray(cat.rows) ? (cat.rows as RawRow[]) : []
    const rows = rawRows
      .map((row) => normalizeRow(row, unit))
      .filter((row): row is BenchmarkRow => row !== null)

    return {
      id: toStringOr(cat.id, 'port-discovery') as BenchmarkCategoryId,
      label: toStringOr(cat.label, 'benchmark'),
      headline: toStringOr(cat.headline, ''),
      unit,
      lowerIsBetter:
        typeof cat.lowerIsBetter === 'boolean'
          ? cat.lowerIsBetter
          : typeof cat.lower_is_better === 'boolean'
            ? cat.lower_is_better
            : true,
      garroteCommand: toStringOr(cat.garroteCommand ?? cat.garrote_command, ''),
      rivalLabel: toStringOr(cat.rivalLabel ?? cat.rival_label, ''),
      rows,
    }
  })

  const hasRows = categories.some((cat) => cat.rows.length > 0)
  const measured = raw.measured === true && hasRows
  const machineObj =
    raw.machine && typeof raw.machine === 'object'
      ? (raw.machine as BenchmarkMachine)
      : null

  return {
    measured,
    status: measured ? 'measured' : 'pending',
    note: toStringOr(
      raw.note,
      'Benchmarks pending v0.1 release run — run bench/run.sh.',
    ),
    machine: machineObj,
    bloodVersion: toStringOr(raw.bloodVersion ?? raw.blood_version, '0.0.22'),
    garroteVersion: toStringOr(
      raw.garroteVersion ?? raw.garrote_version,
      '0.1.0',
    ),
    categories,
  }
}

export function formatMetric(value: number, unit: string): string {
  if (unit === 'KB' && value >= 1024) {
    return `${(value / 1024).toFixed(2)} MB`
  }
  if (value >= 100) {
    return `${value.toFixed(0)} ${unit}`
  }
  if (value >= 10) {
    return `${value.toFixed(1)} ${unit}`
  }
  return `${value.toFixed(2)} ${unit}`
}

export function formatMultiplier(speedup: number, lowerIsBetter: boolean): string {
  if (!Number.isFinite(speedup) || speedup <= 0) return '—'
  if (speedup >= 1) {
    const label = speedup >= 10 ? speedup.toFixed(1) : speedup.toFixed(2)
    return `${label}× ${lowerIsBetter ? 'faster' : 'higher'}`
  }
  const slower = 1 / speedup
  const label = slower >= 10 ? slower.toFixed(1) : slower.toFixed(2)
  return `${label}× slower`
}
