import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface PackageBloodMeta {
  name: string;
  toolchain: string;
  version: string;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Expected JSON object');
  }
  return Object.fromEntries(Object.entries(parsed));
}

function getStringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

const siteDir = resolve(import.meta.dirname, '..');
const repoDir = resolve(siteDir, '..');
const dataDir = resolve(siteDir, 'src/data');
const packageBloodPath = resolve(repoDir, 'package.blood');
const modelBloodPath = resolve(repoDir, 'src/model.blood');
const engineTestsBloodPath = resolve(repoDir, 'src/engine_tests.blood');
const sitePackageJsonPath = resolve(siteDir, 'package.json');

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const setVersionIndex = args.indexOf('--set-version');
const targetVersion = setVersionIndex === -1 ? '' : (args[setVersionIndex + 1] ?? '');

if (checkOnly && setVersionIndex !== -1) {
  console.error('error: --check and --set-version cannot be combined');
  process.exit(1);
}

if (setVersionIndex !== -1) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(targetVersion)) {
    console.error(`error: invalid semver version for --set-version: '${targetVersion}'`);
    process.exit(1);
  }
  updateVersionFiles(targetVersion);
}

function parsePackageBlood(source: string): PackageBloodMeta {
  const requireField = (field: string): string => {
    const match = source.match(new RegExp(`^\\s*${field}:\\s*"([^"]+)"`, 'mu'));
    if (!match?.[1]) {
      throw new Error(`Missing required field '${field}' in ${packageBloodPath}`);
    }
    return match[1];
  };
  return {
    name: requireField('name'),
    toolchain: requireField('toolchain'),
    version: requireField('version'),
  };
}

function replaceExactlyOnce(
  path: string,
  pattern: RegExp,
  replacement: string,
  label: string
): void {
  const source = readFileSync(path, 'utf8');
  const matches = source.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`));
  if (matches?.length !== 1) {
    throw new Error(
      `Expected exactly 1 match for ${label} in ${path}, found ${matches?.length ?? 0}`
    );
  }
  const updated = source.replace(pattern, replacement);
  if (updated !== source) {
    writeFileSync(path, updated, 'utf8');
  }
}

function updateVersionFiles(version: string): void {
  replaceExactlyOnce(
    packageBloodPath,
    /^(\s*version:\s*)"[^"]+"/mu,
    `$1"${version}"`,
    'package.blood version'
  );
  replaceExactlyOnce(
    modelBloodPath,
    /^(pub const VERSION: str = )"[^"]+"/mu,
    `$1"${version}"`,
    'src/model.blood VERSION'
  );
  replaceExactlyOnce(
    engineTestsBloodPath,
    /(assert std\.text\.contains\(std\.sys\.Stdio\.Capture\.stdout_text\(\)\?, "garrote )[^"]+("\))/u,
    `$1${version}$2`,
    'src/engine_tests.blood --version assertion'
  );
  replaceExactlyOnce(
    sitePackageJsonPath,
    /^(\s*"version":\s*)"[^"]+"/mu,
    `$1"${version}"`,
    'site/package.json version'
  );
}

function syncFileContent(
  destPath: string,
  expectedContent: string,
  label: string,
  driftList: string[]
): void {
  const current = existsSync(destPath) ? readFileSync(destPath, 'utf8') : null;
  if (current === expectedContent) {
    return;
  }
  if (checkOnly) {
    driftList.push(label);
    return;
  }
  writeFileSync(destPath, expectedContent, 'utf8');
}

function requireSourceFile(path: string): string {
  if (!existsSync(path)) {
    console.error(`error: required source file not found: ${path}`);
    process.exit(1);
  }
  return readFileSync(path, 'utf8');
}

mkdirSync(dataDir, { recursive: true });

const drift: string[] = [];

const parsed = parsePackageBlood(requireSourceFile(packageBloodPath));
const metaPath = resolve(dataDir, 'meta.json');
const existing = existsSync(metaPath) ? parseJsonObject(readFileSync(metaPath, 'utf8')) : {};
const nextMeta = {
  name: parsed.name,
  version: parsed.version,
  toolchain: parsed.toolchain,
  siteUrl: getStringField(existing, 'siteUrl') ?? 'https://garrote.hu553in.dev',
  repoUrl: getStringField(existing, 'repoUrl') ?? 'https://github.com/hu553in/garrote',
  bloodUrl: getStringField(existing, 'bloodUrl') ?? 'https://blood-lang.org',
  homebrewFormula: getStringField(existing, 'homebrewFormula') ?? 'hu553in/tap/garrote',
  platforms: getStringField(existing, 'platforms') ?? 'macOS 15+ arm64 and Linux x86-64',
};
syncFileContent(
  metaPath,
  `${JSON.stringify(nextMeta, null, 2)}\n`,
  'site/src/data/meta.json',
  drift
);

if (checkOnly) {
  const modelMatch = requireSourceFile(modelBloodPath).match(
    /^pub const VERSION: str = "([^"]+)"/mu
  );
  if (modelMatch?.[1] !== parsed.version) {
    drift.push(`src/model.blood VERSION (${modelMatch?.[1] ?? 'missing'} != ${parsed.version})`);
  }
  const testMatch = requireSourceFile(engineTestsBloodPath).match(
    /assert std\.text\.contains\(std\.sys\.Stdio\.Capture\.stdout_text\(\)\?, "garrote ([^"]+)"\)/u
  );
  if (testMatch?.[1] !== parsed.version) {
    drift.push(
      `src/engine_tests.blood --version (${testMatch?.[1] ?? 'missing'} != ${parsed.version})`
    );
  }
  const sitePkgVersion = getStringField(
    parseJsonObject(requireSourceFile(sitePackageJsonPath)),
    'version'
  );
  if (sitePkgVersion !== parsed.version) {
    drift.push(`site/package.json version (${sitePkgVersion ?? 'missing'} != ${parsed.version})`);
  }
}

const benchSource = resolve(repoDir, 'bench/results.json');
const benchDest = resolve(dataDir, 'benchmarks.json');
syncFileContent(benchDest, requireSourceFile(benchSource), 'site/src/data/benchmarks.json', drift);

const installSource = resolve(repoDir, 'install.sh');
const installDest = resolve(dataDir, 'install.sh');
syncFileContent(installDest, requireSourceFile(installSource), 'site/src/data/install.sh', drift);

if (checkOnly && drift.length > 0) {
  console.error(`Synced site data or versions are out of date:\n- ${drift.join('\n- ')}`);
  console.error('Run `bun --cwd site sync` to update synced files.');
  process.exit(1);
}
