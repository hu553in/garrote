import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

interface PackageBloodMeta {
  name: string;
  toolchain: string;
  version: string;
}

interface SyncPaths {
  repoDir: string;
  dataDir: string;
  packageBloodPath: string;
  modelBloodPath: string;
  sitePackageJsonPath: string;
}

interface PendingWrite {
  path: string;
  content: string;
}

type SyncMode = { kind: 'sync' } | { kind: 'check' } | { kind: 'set-version'; version: string };

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const MIRRORED_FILES = [
  ['bench/results.json', 'benchmarks.json'],
  ['install.sh', 'install.sh'],
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error('Expected JSON object');
  }
  return parsed;
}

function getStringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function resolvePaths(repoDir: string): SyncPaths {
  const siteDir = resolve(repoDir, 'site');
  return {
    repoDir,
    dataDir: resolve(siteDir, 'src/data'),
    packageBloodPath: resolve(repoDir, 'package.blood'),
    modelBloodPath: resolve(repoDir, 'src/model.blood'),
    sitePackageJsonPath: resolve(siteDir, 'package.json'),
  };
}

function parseSyncArgs(args: readonly string[]): SyncMode {
  if (args.length === 0) {
    return { kind: 'sync' };
  }
  if (args.length === 1 && args[0] === '--check') {
    return { kind: 'check' };
  }
  if (args.length === 2 && args[0] === '--set-version') {
    const version = args[1] ?? '';
    if (!SEMVER_RE.test(version)) {
      throw new Error(`Invalid semver version for --set-version: '${version}'`);
    }
    return { kind: 'set-version', version };
  }
  throw new Error(
    `Invalid arguments: ${args.join(' ')}. Usage: sync-data.ts [--check | --set-version <X.Y.Z>]`
  );
}

function parsePackageBlood(source: string, packageBloodPath: string): PackageBloodMeta {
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

function requireSourceFile(path: string): string {
  if (!existsSync(path)) {
    throw new Error(`Required source file not found: ${path}`);
  }
  return readFileSync(path, 'utf8');
}

function destinationExists(repoDir: string, path: string): boolean {
  const label = relative(repoDir, path);
  let current = repoDir;
  for (const part of label.split(sep)) {
    current = resolve(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return false;
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to use symlink path for ${label}: ${current}`);
    }
    if (current === path) {
      if (!stat.isFile()) throw new Error(`Expected regular file: ${current}`);
      return true;
    }
    if (!stat.isDirectory()) throw new Error(`Expected directory: ${current}`);
  }
  return false;
}

function applyWritesWithRollback(repoDir: string, writes: readonly PendingWrite[]): void {
  const backups: { path: string; previous: Buffer | null }[] = [];
  const createdDirs: { leaf: string; top: string }[] = [];
  try {
    for (const write of writes) {
      const previous = destinationExists(repoDir, write.path) ? readFileSync(write.path) : null;
      const parentDir = dirname(write.path);
      const createdTop = mkdirSync(parentDir, { recursive: true });
      if (createdTop !== undefined) {
        createdDirs.push({ leaf: parentDir, top: createdTop });
      }
      backups.push({ path: write.path, previous });
      writeFileSync(write.path, write.content, 'utf8');
    }
  } catch (error) {
    for (const backup of backups.toReversed()) {
      try {
        if (backup.previous === null) {
          rmSync(backup.path, { force: true });
        } else if (!readFileSync(backup.path).equals(backup.previous)) {
          writeFileSync(backup.path, backup.previous);
        }
      } catch (restoreError) {
        console.error(`Failed to restore ${backup.path}`, restoreError);
      }
    }
    for (const { leaf, top } of createdDirs.toReversed()) {
      let cur = leaf;
      while (true) {
        try {
          rmdirSync(cur);
        } catch {
          break;
        }
        if (cur === top) break;
        const next = dirname(cur);
        if (next === cur) break;
        cur = next;
      }
    }
    throw error;
  }
}

export function syncData(options: { repoDir: string; args?: readonly string[] }): void {
  const paths = resolvePaths(options.repoDir);
  const mode = parseSyncArgs(options.args ?? []);
  const checkOnly = mode.kind === 'check';

  const writes: PendingWrite[] = [];
  function versionSource(path: string, pattern: RegExp, label: string) {
    destinationExists(paths.repoDir, path);
    const source = requireSourceFile(path);
    const matches = [...source.matchAll(pattern)];
    if (matches.length !== 1 || !matches[0]?.[2]) {
      throw new Error(`Expected exactly 1 match for ${label} in ${path}, found ${matches.length}`);
    }
    if (mode.kind !== 'set-version') return { content: source, version: matches[0][2] };
    const content = source.replace(pattern, `$1"${mode.version}"`);
    if (content !== source) writes.push({ path, content });
    return { content, version: mode.version };
  }

  const { content: packageBloodSource } = versionSource(
    paths.packageBloodPath,
    /^(\s*version:\s*)"([^"]+)"/gmu,
    'package.blood version'
  );
  const { version: modelVersion } = versionSource(
    paths.modelBloodPath,
    /^(pub const VERSION: str = )"([^"]+)"/gmu,
    'src/model.blood VERSION'
  );
  const { content: sitePkgSource } = versionSource(
    paths.sitePackageJsonPath,
    /("version"\s*:\s*)"([^"]+)"/gu,
    'site/package.json version'
  );
  const parsed = parsePackageBlood(packageBloodSource, paths.packageBloodPath);
  if (!SEMVER_RE.test(parsed.version)) {
    throw new Error(`Invalid semver version in package.blood: '${parsed.version}'`);
  }
  const sitePkg = parseJsonObject(sitePkgSource);
  const requirePkgString = (key: string): string => {
    const value = getStringField(sitePkg, key);
    if (!value) {
      throw new Error(`Missing required field '${key}' in ${paths.sitePackageJsonPath}`);
    }
    return value;
  };

  const versionDrift: string[] = [];
  if (modelVersion !== parsed.version) {
    versionDrift.push(`src/model.blood VERSION (${modelVersion} != ${parsed.version})`);
  }
  const sitePkgVersion = requirePkgString('version');
  if (sitePkgVersion !== parsed.version) {
    versionDrift.push(`site/package.json version (${sitePkgVersion} != ${parsed.version})`);
  }

  const nextMeta = {
    name: parsed.name,
    version: parsed.version,
    toolchain: parsed.toolchain,
    siteUrl: requirePkgString('homepage'),
    repoUrl: requirePkgString('repository'),
  };
  const targets: readonly [destPath: string, expectedContent: string, label: string][] = [
    [
      resolve(paths.dataDir, 'meta.json'),
      `${JSON.stringify(nextMeta, null, 2)}\n`,
      'site/src/data/meta.json',
    ],
    ...MIRRORED_FILES.map(([sourceRel, destName]): [string, string, string] => {
      const content = requireSourceFile(resolve(paths.repoDir, sourceRel));
      if (destName.endsWith('.json')) {
        parseJsonObject(content);
      }
      return [resolve(paths.dataDir, destName), content, `site/src/data/${destName}`];
    }),
  ];

  const drift: string[] = [];
  for (const [path, content, label] of targets) {
    if (destinationExists(paths.repoDir, path) && readFileSync(path, 'utf8') === content) continue;
    if (checkOnly) drift.push(label);
    else writes.push({ path, content });
  }

  if (versionDrift.length > 0 || drift.length > 0) {
    const allDrift = [...versionDrift, ...drift];
    const hints: string[] = [];
    if (versionDrift.length > 0) {
      hints.push(
        `Run \`bun --cwd site sync --set-version ${parsed.version}\` to align version declarations.`
      );
    }
    if (drift.length > 0) {
      hints.push('Run `bun --cwd site sync` to update synced site data.');
    }
    throw new Error(
      `Synced site data or versions are out of date:\n- ${allDrift.join('\n- ')}\n${hints.join('\n')}`
    );
  }

  if (!checkOnly) {
    applyWritesWithRollback(paths.repoDir, writes);
  }
}

if (import.meta.main) {
  try {
    syncData({ repoDir: resolve(import.meta.dirname, '../..'), args: process.argv.slice(2) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`error: ${message}`);
    process.exit(1);
  }
}
