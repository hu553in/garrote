import assert from 'node:assert/strict'
import { negotiateAccept } from '../src/lib/accept.ts'
import { normalizeBenchmarks } from '../src/lib/benchmarks.ts'

const cases = [
  { name: 'null header defaults to html', header: null, expected: 'html' },
  { name: 'empty string defaults to html', header: '', expected: 'html' },
  { name: 'whitespace-only defaults to html', header: '   ', expected: 'html' },
  { name: 'empty comma list defaults to html', header: ' , , ', expected: 'html' },
  { name: 'wildcard */* returns html', header: '*/*', expected: 'html' },
  { name: 'text/* returns html', header: 'text/*', expected: 'html' },
  { name: 'uppercase TEXT/HTML returns html', header: 'TEXT/HTML', expected: 'html' },
  { name: 'uppercase TEXT/MARKDOWN returns markdown', header: 'TEXT/MARKDOWN', expected: 'markdown' },
  { name: 'uppercase Q parameter works', header: 'text/html;Q=0.5, text/markdown;Q=0.9', expected: 'markdown' },
  {
    name: 'browser default Accept returns html',
    header: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    expected: 'html',
  },
  {
    name: 'explicit markdown tie with html prefers markdown',
    header: 'text/markdown, text/html',
    expected: 'markdown',
  },
  {
    name: 'explicit html then markdown tie prefers markdown',
    header: 'text/html, text/markdown',
    expected: 'markdown',
  },
  {
    name: 'html higher q than markdown returns html',
    header: 'text/html, text/markdown;q=0.9',
    expected: 'html',
  },
  {
    name: 'markdown higher q than html returns markdown',
    header: 'text/markdown;q=0.9, text/html;q=0.8',
    expected: 'markdown',
  },
  {
    name: 'comma inside quoted param does not split media range',
    header: 'text/markdown;variant="foo,bar";q=0, text/html;q=0.7',
    expected: 'html',
  },
  {
    name: 'semicolon and fake q inside quoted param are ignored',
    header: 'text/markdown;variant="a;q=1";q=0, text/html;q=0.7',
    expected: 'html',
  },
  {
    name: 'escaped quotes inside quoted param do not terminate string early',
    header: 'text/markdown;variant="a\\",text/html;q=1";q=0, text/html;q=0.5',
    expected: 'html',
  },
  {
    name: 'unterminated quoted string alone is rejected',
    header: 'text/markdown;variant="unterminated',
    expected: 'not-acceptable',
  },
  {
    name: 'valid range before unterminated tail still negotiates',
    header: 'text/html, text/markdown;variant="unterminated',
    expected: 'html',
  },
  { name: 'scientific notation q=1e0 rejected', header: 'text/markdown;q=1e0', expected: 'not-acceptable' },
  { name: 'scientific notation q=1e0 ignored when valid html present', header: 'text/markdown;q=1e0, text/html;q=0.5', expected: 'html' },
  { name: 'q=NaN rejected', header: 'text/markdown;q=NaN', expected: 'not-acceptable' },
  { name: 'negative q=-0.5 rejected', header: 'text/markdown;q=-0.5', expected: 'not-acceptable' },
  { name: 'q=1.5 above 1 rejected', header: 'text/markdown;q=1.5', expected: 'not-acceptable' },
  { name: 'q=0.1234 with 4 decimals rejected', header: 'text/markdown;q=0.1234', expected: 'not-acceptable' },
  { name: 'q=1.0000 with 4 decimals rejected', header: 'text/markdown;q=1.0000', expected: 'not-acceptable' },
  { name: 'leading dot q=.5 rejected', header: 'text/markdown;q=.5', expected: 'not-acceptable' },
  { name: 'quoted q="0.9" rejected', header: 'text/markdown;q="0.9"', expected: 'not-acceptable' },
  { name: 'duplicate q parameter rejected', header: 'text/markdown;q=0.5;q=0.9', expected: 'not-acceptable' },
  { name: 'q=1.000 valid', header: 'text/markdown;q=1.000', expected: 'markdown' },
  { name: 'q=0.123 valid', header: 'text/markdown;q=0.123', expected: 'markdown' },
  { name: 'q=1. trailing dot valid per RFC 9110', header: 'text/markdown;q=1.', expected: 'markdown' },
  { name: 'q=0. trailing dot excludes representation', header: 'text/markdown;q=0.', expected: 'not-acceptable' },
  {
    name: 'non-utf-8 charset on markdown does not match our utf-8 markdown',
    header: 'text/markdown;charset=iso-8859-1, text/html',
    expected: 'html',
  },
  {
    name: 'non-utf-8 charset alone returns not-acceptable',
    header: 'text/markdown;charset=iso-8859-1',
    expected: 'not-acceptable',
  },
  {
    name: 'non-utf-8 charset on html returns not-acceptable',
    header: 'text/html;charset=iso-8859-1',
    expected: 'not-acceptable',
  },
  {
    name: 'quoted uppercase charset="UTF-8" matches markdown',
    header: 'text/markdown;charset="UTF-8"',
    expected: 'markdown',
  },
  {
    name: 'text/html;charset=utf-8 returns html',
    header: 'text/html;charset=utf-8',
    expected: 'html',
  },
  {
    name: 'charset=utf-8 specificity overrides bare type/subtype',
    header: 'text/markdown;charset=utf-8;q=0, text/markdown;q=0.8, text/html;q=0.5',
    expected: 'html',
  },
  {
    name: 'explicit markdown q=0 overrides text/* wildcard',
    header: 'text/markdown;q=0, text/*;q=0.8',
    expected: 'html',
  },
  {
    name: 'explicit html q=0 overrides */* wildcard',
    header: 'text/html;q=0, */*;q=0.5',
    expected: 'markdown',
  },
  {
    name: 'explicit both q=0 overrides */* wildcard',
    header: 'text/html;q=0, text/markdown;q=0, */*;q=1',
    expected: 'not-acceptable',
  },
  {
    name: 'invalid */html wildcard rejected',
    header: '*/html',
    expected: 'not-acceptable',
  },
  {
    name: 'unacceptable image/png returns not-acceptable',
    header: 'image/png',
    expected: 'not-acceptable',
  },
  {
    name: 'unacceptable application/json returns not-acceptable',
    header: 'application/json',
    expected: 'not-acceptable',
  },
  {
    name: 'unsupported markdown variant=Original;q=1 does not override plain markdown;q=0',
    header: 'text/markdown;variant=Original;q=1, text/markdown;q=0, text/html;q=0.7',
    expected: 'html',
  },
  {
    name: 'unsupported markdown variant alone returns not-acceptable',
    header: 'text/markdown;variant=Original',
    expected: 'not-acceptable',
  },
  {
    name: 'unsupported html media parameter alone returns not-acceptable',
    header: 'text/html;level=2',
    expected: 'not-acceptable',
  },
  {
    name: 'RFC 9110 accept-ext parameters after q are permitted',
    header: 'text/markdown;q=0.9;ext="a,b";flag, text/html;q=0.5',
    expected: 'markdown',
  },
  {
    name: 'post-weight incompatible charset=iso-8859-1 is still rejected',
    header: 'text/markdown;q=1;charset=iso-8859-1, text/html;q=0.7',
    expected: 'html',
  },
  {
    name: 'post-weight compatible charset=utf-8 is accepted',
    header: 'text/markdown;q=0.9;charset=utf-8, text/html;q=0.5',
    expected: 'markdown',
  },
]

let passed = 0
for (const tc of cases) {
  const actual = negotiateAccept(tc.header)
  assert.equal(
    actual,
    tc.expected,
    `FAIL [${tc.name}]: Accept=${JSON.stringify(tc.header)} expected=${tc.expected} actual=${actual}`,
  )
  passed += 1
}

// Verify custom / Linux benchmark binary provenance makes no Mach-O or generic release claims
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
})
const sizeCat = customLinux.categories.find((c) => c.id === 'binary-size')
assert.ok(sizeCat, 'binary-size category missing')
assert.equal(customLinux.machine?.builtByBench, false)
assert.ok(!sizeCat.headline.includes('Mach-O'), `custom Linux headline leaked Mach-O: ${sizeCat.headline}`)
assert.ok(!sizeCat.headline.includes('BLOOD_CPU=generic'), `custom binary headline claimed generic release: ${sizeCat.headline}`)
assert.ok(!sizeCat.garroteCommand.includes('--release'), `custom binary command claimed --release: ${sizeCat.garroteCommand}`)

console.log(`accept.ts + benchmarks.ts: ${passed}/${cases.length} Accept cases + provenance checks passed`)
