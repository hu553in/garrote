import { describe, expect, test } from 'bun:test';

import { BENCHMARK_DATA } from '../content/site-content';
import {
  formatBuildLabel,
  formatHyperfineSummary,
  formatMetric,
  formatMultiplier,
  normalizeBenchmarks,
  renderBenchmarksMarkdown,
} from './benchmarks';

const DEFAULTS = { toolchain: '0.0.23', version: '0.1.0' };
const BENCH_URL = 'https://github.com/hu553in/garrote/tree/main/bench';

describe('normalizeBenchmarks', () => {
  test('extracts machine metadata, version prefixes, unknown fallbacks, and single-row payloads', () => {
    const data = normalizeBenchmarks(
      {
        environment: {
          os: 'Linux 6.8.0',
          arch: 'x86_64',
          cpu: 'AMD EPYC',
          blood_version: 'blood 0.9.1 (#d1b78d0b, store vintage #ce5d0f30)',
          garrote_version: 'garrote 0.2.0',
          hyperfine_version: 'hyperfine 2.0.0',
          built_by_bench: false,
          warmup: 3,
          runs: 25,
        },
        benchmarks: {
          cold_start: [
            {
              name: 'garrote --version',
              mean_ms: 8.45,
              stddev_ms: 2.58,
              median_ms: 7.9,
              min_ms: 6.1,
              max_ms: 14.2,
            },
          ],
          binary_size: [{ name: 'garrote (custom binary: garrote-dev)', bytes: 950_000 }],
        },
      },
      DEFAULTS
    );

    expect(data.measured).toBe(true);
    expect(data.bloodVersion).toBe('0.9.1');
    expect(data.garroteVersion).toBe('0.2.0');
    expect(data.machine).toEqual({
      os: 'Linux 6.8.0',
      arch: 'x86_64',
      cpu: 'AMD EPYC',
      hyperfine: 'hyperfine 2.0.0',
      builtByBench: false,
      warmup: 3,
      runs: 25,
    });

    const coldCat = data.categories.find(cat => cat.id === 'cold-start');
    expect(coldCat?.payload).toEqual({
      kind: 'timed',
      label: 'garrote --version',
      meanMs: 8.45,
      stddevMs: 2.58,
      medianMs: 7.9,
      minMs: 6.1,
      maxMs: 14.2,
      runs: 25,
    });

    const sizeCat = data.categories.find(cat => cat.id === 'binary-size');
    expect(sizeCat?.headline).toBe('Custom binary passed to bench/run.ts.');
    expect(sizeCat?.payload).toEqual({
      kind: 'size',
      label: 'garrote (custom binary: garrote-dev)',
      bytes: 950_000,
    });
  });

  test('sanitizes whitespace, unknown strings, bare prefixes, and invalid numbers', () => {
    const data = normalizeBenchmarks(
      {
        environment: {
          os: '   ',
          arch: 'unknown',
          cpu: ' Unknown ',
          hyperfine_version: 'unknown',
          blood_version: 'blood   ',
          garrote_version: 'garrote unknown',
          built_by_bench: true,
          warmup: -5,
          runs: 12.5,
        },
        benchmarks: {
          cold_start: [
            {
              name: 'garrote --version',
              mean_ms: 10,
              stddev_ms: -2,
              median_ms: 0,
              min_ms: -1,
              max_ms: Number.NaN,
              runs: 0,
            },
            { name: 'broken-rival', mean_ms: 0 },
          ],
          binary_size: [
            { name: 'garrote (--release)', bytes: 500_000 },
            { name: 'broken-rival', bytes: -1 },
          ],
        },
      },
      DEFAULTS
    );

    expect(data.bloodVersion).toBeNull();
    expect(data.garroteVersion).toBeNull();
    expect(data.machine).toEqual({
      os: undefined,
      arch: undefined,
      cpu: undefined,
      hyperfine: undefined,
      builtByBench: true,
      warmup: undefined,
      runs: undefined,
    });

    const coldCat = data.categories.find(cat => cat.id === 'cold-start');
    expect(coldCat?.payload).toEqual({
      kind: 'timed',
      label: 'garrote --version',
      meanMs: 10,
      stddevMs: undefined,
      medianMs: undefined,
      minMs: undefined,
      maxMs: undefined,
      runs: undefined,
    });
    expect(formatHyperfineSummary(data.machine)).toBe('hyperfine');

    const sizeCat = data.categories.find(cat => cat.id === 'binary-size');
    expect(sizeCat?.payload).toEqual({
      kind: 'size',
      label: 'garrote (--release)',
      bytes: 500_000,
    });

    const customNoCompiler = normalizeBenchmarks(
      {
        environment: {
          built_by_bench: false,
          garrote_version: '  unknown  ',
        },
        benchmarks: { cold_start: [{ name: 'garrote', mean_ms: 5 }] },
      },
      DEFAULTS
    );
    expect(customNoCompiler.bloodVersion).toBeNull();
    expect(customNoCompiler.garroteVersion).toBeNull();

    const hyphenated = normalizeBenchmarks(
      {
        environment: {
          built_by_bench: true,
          blood_version: 'blood-dev 0.0.24',
        },
        benchmarks: { cold_start: [{ name: 'garrote', mean_ms: 5 }] },
      },
      DEFAULTS
    );
    expect(hyphenated.bloodVersion).toBe('blood-dev');
  });

  test('computes timed and size comparison ratios for faster and slower rivals while skipping invalid entries', () => {
    const data = normalizeBenchmarks(
      {
        benchmarks: {
          port_discovery: [{ name: 'lsof -nP', mean_ms: 60, runs: 99 }],
          cold_start: [
            { name: 'garrote --version', mean_ms: 20, runs: 7 },
            { name: 'lsof -nP', mean_ms: 60 },
            { name: 'faster-rival', mean_ms: 10 },
            { name: 'broken-zero', mean_ms: 0, runs: 99 },
            { name: 'broken-negative', mean_ms: -5 },
            'not-a-record',
          ],
          binary_size: [
            { name: 'garrote (--release)', bytes: 1_048_576 },
            { name: 'rival', bytes: 3_145_728 },
          ],
        },
      },
      DEFAULTS
    );

    expect(renderBenchmarksMarkdown(data, BENCH_URL)).toStartWith('### Startup time');
    expect(data.machine?.runs).toBe(7);
    expect(formatHyperfineSummary(data.machine)).toBe('hyperfine (--runs 7)');
    expect(formatBuildLabel(data.machine)).toBe('unknown');

    const timedCat = data.categories.find(cat => cat.id === 'cold-start');
    expect(timedCat?.payload).toEqual({
      kind: 'comparison',
      unit: 'ms',
      rows: [
        { rival: 'lsof -nP', garroteValue: 20, rivalValue: 60, speedup: 3 },
        { rival: 'faster-rival', garroteValue: 20, rivalValue: 10, speedup: 0.5 },
      ],
    });

    const sizeCat = data.categories.find(cat => cat.id === 'binary-size');
    expect(sizeCat?.payload).toEqual({
      kind: 'comparison',
      unit: 'bytes',
      rows: [
        {
          rival: 'rival',
          garroteValue: 1_048_576,
          rivalValue: 3_145_728,
          speedup: 3,
        },
      ],
    });
  });

  test('keeps zero warmup without borrowing run counts from a different benchmark', () => {
    const data = normalizeBenchmarks(
      {
        environment: { hyperfine_version: 'hyperfine 2.0.0', warmup: 0 },
        benchmarks: {
          port_discovery: [{ name: 'garrote list', mean_ms: 10, runs: 7 }],
          cold_start: [{ name: 'garrote --version', mean_ms: 5 }],
        },
      },
      DEFAULTS
    );

    const cold = data.categories.find(cat => cat.id === 'cold-start')?.payload;
    expect(cold).toMatchObject({ kind: 'timed', runs: undefined });
    expect(renderBenchmarksMarkdown(data, BENCH_URL)).toStartWith(
      'Measured: hyperfine 2.0.0 (--warmup 0).'
    );
  });

  test('keeps the measured count when it contradicts the environment and omits shared runs', () => {
    const data = normalizeBenchmarks(
      {
        environment: { runs: 1000, warmup: 0 },
        benchmarks: { cold_start: [{ name: 'garrote --version', mean_ms: 5, runs: 7 }] },
      },
      DEFAULTS
    );

    const cold = data.categories.find(cat => cat.id === 'cold-start')?.payload;
    expect(cold).toMatchObject({ kind: 'timed', runs: 7 });
    expect(formatHyperfineSummary(data.machine)).toBe('hyperfine (--warmup 0)');
  });

  test('omits shared runs when a displayed rival has a different count', () => {
    const data = normalizeBenchmarks(
      {
        benchmarks: {
          port_discovery: [
            { name: 'garrote list', mean_ms: 10, runs: 1000 },
            { name: 'lsof', mean_ms: 60, runs: 7 },
          ],
          cold_start: [{ name: 'garrote --version', mean_ms: 5, runs: 1000 }],
        },
      },
      DEFAULTS
    );

    expect(formatHyperfineSummary(data.machine)).toBe('hyperfine');
  });

  test('reports pending state across all categories when no valid garrote measurements exist', () => {
    const empty = normalizeBenchmarks(
      {
        benchmarks: {
          port_discovery: [{ name: 'lsof -nP', mean_ms: 60 }],
          cold_start: [{ name: 'garrote --version', mean_ms: 0 }],
        },
      },
      DEFAULTS
    );
    expect(empty.measured).toBe(false);
    expect(empty.machine).toBeNull();
    expect(empty.bloodVersion).toBe('0.0.23');
    expect(empty.garroteVersion).toBe('0.1.0');
    expect(empty.categories.map(cat => [cat.id, cat.payload.kind])).toEqual([
      ['port-discovery', 'pending'],
      ['cold-start', 'pending'],
      ['binary-size', 'pending'],
    ]);
    expect(empty.categories.find(cat => cat.id === 'binary-size')?.headline).toBe(
      'Measured binary.'
    );
  });

  test('parses committed site benchmark artifact with all three suites populated', () => {
    expect(BENCHMARK_DATA.measured).toBe(true);
    expect(BENCHMARK_DATA.machine).not.toBeNull();
    expect(BENCHMARK_DATA.categories).toHaveLength(3);
    for (const cat of BENCHMARK_DATA.categories) {
      expect(cat.payload.kind).not.toBe('pending');
    }
  });
});

describe('formatMultiplier', () => {
  test('uses faster/slower/equal for timed ms benchmarks', () => {
    expect(formatMultiplier(2.84, 'ms')).toBe('2.84× faster');
    expect(formatMultiplier(12.34, 'ms')).toBe('12.3× faster');
    expect(formatMultiplier(1, 'ms')).toBe('equal');
    expect(formatMultiplier(0.999, 'ms')).toBe('equal');
    expect(formatMultiplier(0.5, 'ms')).toBe('2.00× slower');
    expect(formatMultiplier(0.08, 'ms')).toBe('12.5× slower');
  });

  test('uses smaller/larger/equal for bytes size benchmarks', () => {
    expect(formatMultiplier(3.25, 'bytes')).toBe('3.25× smaller');
    expect(formatMultiplier(1.001, 'bytes')).toBe('equal');
    expect(formatMultiplier(0.5, 'bytes')).toBe('2.00× larger');
  });
});

describe('formatMetric', () => {
  test('formats KiB, MiB, and ms ranges cleanly', () => {
    expect(formatMetric(512 * 1024, 'bytes')).toBe('512 KiB');
    expect(formatMetric(1040 * 1024, 'bytes')).toBe('1.02 MiB');
    expect(formatMetric(6.924, 'ms')).toBe('6.92 ms');
    expect(formatMetric(19.94, 'ms')).toBe('19.9 ms');
    expect(formatMetric(142.4, 'ms')).toBe('142 ms');
  });
});

describe('renderBenchmarksMarkdown', () => {
  test('renders pending fallback, provenance facts, escaped tables, timed stats, and size payloads', () => {
    const pendingMd = renderBenchmarksMarkdown(normalizeBenchmarks({}, DEFAULTS), BENCH_URL);
    expect(pendingMd).toContain('v0.1.0');
    expect(pendingMd).toContain(BENCH_URL);
    expect(pendingMd).not.toContain('### ');

    const measured = normalizeBenchmarks(
      {
        environment: {
          os: 'macOS 15.0',
          arch: 'arm64',
          cpu: 'Apple M4',
          blood_version: 'blood 0.9.1',
          garrote_version: 'garrote 0.2.0',
          hyperfine_version: 'hyperfine 2.1.0',
          built_by_bench: true,
          warmup: 3,
          runs: 25,
        },
        benchmarks: {
          port_discovery: [
            { name: 'garrote list :<port>', mean_ms: 25 },
            { name: 'lsof -ti :3000 | sort', mean_ms: 100 },
          ],
          cold_start: [{ name: 'garrote --version', mean_ms: 8.45, stddev_ms: 1.2, median_ms: 8 }],
          binary_size: [{ name: 'garrote (--release)', bytes: 1_048_576 }],
        },
      },
      DEFAULTS
    );
    const md = renderBenchmarksMarkdown(measured, BENCH_URL);
    expect(md).toContain('garrote v0.2.0');
    expect(md).toContain('Blood v0.9.1');
    expect(md).toContain('Apple M4');
    expect(md).toContain('macOS 15.0 (arm64)');
    expect(md).toContain(' · hyperfine 2.1.0 (--warmup 3 --runs 25) · ');
    expect(md).toContain('make build-blood');
    expect(md).toContain('### Port discovery');
    expect(md).toContain('Baseline time');
    expect(md).toContain('Speedup');
    expect(md).toContain('| `lsof -ti :3000 \\| sort` | 25.0 ms | 100 ms | 4.00× faster |');
    expect(md).toContain('8.45 ms mean');
    expect(md).toContain('1.20 ms');
    expect(md).toContain('8.00 ms median');
    expect(md).toContain('1.00 MiB');
    expect(md).toContain('1,048,576 bytes');

    const sizeComparison = normalizeBenchmarks(
      {
        environment: { built_by_bench: false },
        benchmarks: {
          cold_start: [{ name: 'garrote --version', mean_ms: 9 }],
          binary_size: [
            { name: 'garrote (--release)', bytes: 524_288 },
            { name: 'rival', bytes: 1_048_576 },
          ],
        },
      },
      DEFAULTS
    );
    const sizeMd = renderBenchmarksMarkdown(sizeComparison, BENCH_URL);
    expect(sizeMd).toContain('Measured: `custom binary`.');
    expect(sizeMd).not.toContain('make build-blood');
    expect(sizeMd).not.toContain('Blood v');
    expect(sizeMd).toContain('9.00 ms mean');
    expect(sizeMd).not.toContain('median');
    expect(sizeMd).toContain('Baseline size');
    expect(sizeMd).toContain('Ratio');
    expect(sizeMd).toContain('| `rival` | 512 KiB | 1.00 MiB | 2.00× smaller |');
  });
});
