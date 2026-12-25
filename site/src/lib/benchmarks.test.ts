import { describe, expect, test } from 'bun:test';

import { normalizeBenchmarks } from './benchmarks';

describe('normalizeBenchmarks', () => {
  test('preserves custom Linux binary provenance without Mach-O or generic release claims', () => {
    const customLinux = normalizeBenchmarks({
      generated_at: '2026-12-25T10:00:00Z',
      environment: {
        os: 'Linux 6.8.0',
        arch: 'x86_64',
        cpu: 'AMD EPYC',
        blood_version: 'blood 0.0.22',
        garrote_version: 'garrote 0.1.0',
        hyperfine_version: 'hyperfine 2.0.0',
        built_by_bench: false,
        warmup: 5,
        runs: 50,
      },
      benchmarks: {
        binary_size: [{ name: 'garrote (custom binary: garrote-dev)', bytes: 950000, mb: 0.906 }],
      },
    });

    const sizeCat = customLinux.categories.find(category => category.id === 'binary-size');
    expect(sizeCat).toBeDefined();
    expect(customLinux.machine?.builtByBench).toBe(false);
    expect(sizeCat?.headline).not.toContain('Mach-O');
    expect(sizeCat?.headline).not.toContain('BLOOD_CPU=generic');
    expect(sizeCat?.garroteCommand).not.toContain('--release');
  });
});
