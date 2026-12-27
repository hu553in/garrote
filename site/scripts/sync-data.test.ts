import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { syncData } from './sync-data';

const data = 'site/src/data';
const versions = ['package.blood', 'src/model.blood', 'site/package.json'];
const setVersion = ['--set-version', '0.2.3'];

function fixture(version = '0.1.0') {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'garrote-sync-test-'));
  const path = (name: string) => join(dir.path, name);
  const write = (name: string, value: string) => writeFileSync(path(name), value);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  for (const name of ['src', 'bench', 'site']) mkdirSync(path(name));
  write(
    'package.blood',
    `package {\n  name: "garrote"\n  version: "${version}"\n  toolchain: "0.0.23"\n}\n`
  );
  write('src/model.blood', `pub const VERSION: str = "${version}"\n`);
  write('bench/results.json', '{"benchmarks":{}}\n');
  write('install.sh', '#!/bin/sh\necho ok\n');
  write(
    'site/package.json',
    JSON.stringify(
      {
        name: 'garrote-site',
        version,
        homepage: 'https://garrote.hu553in.dev',
        repository: 'https://github.com/hu553in/garrote',
      },
      null,
      2
    )
  );
  return {
    path,
    read,
    write,
    versions: () => versions.map(name => read(name)),
    sync: (...args: string[]) => syncData({ repoDir: dir.path, args }),
    [Symbol.dispose]: () => dir.remove(),
  };
}

describe('syncData', () => {
  test('mirrors the installer and benchmark bytes and builds metadata', () => {
    using repo = fixture();
    repo.sync();
    expect(JSON.parse(repo.read(`${data}/meta.json`))).toEqual({
      name: 'garrote',
      version: '0.1.0',
      toolchain: '0.0.23',
      siteUrl: 'https://garrote.hu553in.dev',
      repoUrl: 'https://github.com/hu553in/garrote',
    });
    expect(repo.read(`${data}/benchmarks.json`)).toBe(repo.read('bench/results.json'));
    expect(repo.read(`${data}/install.sh`)).toBe(repo.read('install.sh'));
    repo.sync('--check');
  });

  test('--check lists stale files without updating them', () => {
    using repo = fixture();
    repo.sync();
    const before = repo.read('install.sh');
    repo.write('install.sh', 'echo changed\n');
    repo.write(`${data}/meta.json`, '{}');
    expect(() => repo.sync('--check')).toThrow(
      /meta\.json[\s\S]*install\.sh[\s\S]*bun --cwd site sync/u
    );
    expect(repo.read(`${data}/install.sh`)).toBe(before);
    expect(repo.read(`${data}/meta.json`)).toBe('{}');
    repo.sync();
    expect(repo.read(`${data}/install.sh`)).toBe('echo changed\n');
    repo.sync('--check');
  });

  for (const file of ['src/model.blood', 'site/package.json']) {
    test(`reports isolated drift in ${file} before writing any files`, () => {
      using repo = fixture();
      repo.write(file, repo.read(file).replace('0.1.0', '0.2.0'));
      const before = repo.versions();
      expect(() => repo.sync('--check')).toThrow(file);
      expect(() => repo.sync()).toThrow('sync --set-version 0.1.0');
      expect(repo.versions()).toEqual(before);
      expect(existsSync(repo.path(data))).toBe(false);
    });
  }

  test('--set-version aligns all declarations and regenerates existing metadata', () => {
    using repo = fixture();
    repo.sync();
    repo.write('package.blood', repo.read('package.blood').replace('0.1.0', '0.2.3'));
    expect(() => repo.sync('--check')).toThrow(/model\.blood VERSION[\s\S]*package\.json version/u);
    expect(JSON.parse(repo.read(`${data}/meta.json`))).toMatchObject({ version: '0.1.0' });
    repo.sync(...setVersion);
    expect(repo.read('src/model.blood')).toContain('pub const VERSION: str = "0.2.3"');
    for (const file of ['site/package.json', `${data}/meta.json`]) {
      expect(JSON.parse(repo.read(file))).toMatchObject({ version: '0.2.3' });
    }
    repo.sync('--check');
  });

  test('refuses unknown arguments and invalid versions without rewriting the repo', () => {
    using repo = fixture();
    const before = repo.versions();
    for (const args of [['--chek'], ['--set-version=0.2.0'], ['--check', ...setVersion]]) {
      expect(() => repo.sync(...args)).toThrow('Invalid arguments');
    }
    for (const version of ['v0.2.0', '01.2.3', '1.02.3', '1.2.03']) {
      expect(() => repo.sync('--set-version', version)).toThrow('Invalid semver');
    }
    expect(repo.versions()).toEqual(before);
    expect(existsSync(repo.path(data))).toBe(false);
  });

  test('accepts a compact package.json and only updates its version', () => {
    using repo = fixture();
    const compact = JSON.stringify(JSON.parse(repo.read('site/package.json')));
    repo.write('site/package.json', compact);
    repo.sync();
    repo.sync(...setVersion);
    expect(repo.read('site/package.json')).toBe(compact.replace('0.1.0', '0.2.3'));
  });

  test('an invalid package version needs an explicit valid replacement', () => {
    using repo = fixture('01.2.3');
    expect(() => repo.sync('--check')).toThrow(/Invalid semver.*package\.blood/u);
    repo.sync(...setVersion);
    expect(repo.read('package.blood')).toContain('version: "0.2.3"');
    repo.sync('--check');
  });

  test('refuses duplicate model declarations before changing other versions', () => {
    using repo = fixture();
    repo.write('src/model.blood', repo.read('src/model.blood').repeat(2));
    const before = repo.versions();
    expect(() => repo.sync('--check')).toThrow('src/model.blood VERSION');
    expect(() => repo.sync(...setVersion)).toThrow('src/model.blood VERSION');
    expect(repo.versions()).toEqual(before);
  });

  test('a missing installer prevents a partial version bump', () => {
    using repo = fixture();
    rmSync(repo.path('install.sh'));
    const before = repo.versions();
    expect(() => repo.sync(...setVersion)).toThrow('install.sh');
    expect(repo.versions()).toEqual(before);
    expect(existsSync(repo.path(data))).toBe(false);
  });

  test('rejects malformed benchmark JSON even when its mirror matches', () => {
    using repo = fixture();
    repo.sync();
    repo.write('bench/results.json', '{');
    repo.write(`${data}/benchmarks.json`, '{');
    expect(() => repo.sync()).toThrow(SyntaxError);
    expect(() => repo.sync('--check')).toThrow(SyntaxError);
  });

  test('rejects a symlinked data directory even with up-to-date files', () => {
    using repo = fixture();
    repo.sync();
    renameSync(repo.path(data), repo.path('other'));
    symlinkSync(repo.path('other'), repo.path(data));
    expect(() => repo.sync('--check')).toThrow(
      'Refusing to use symlink path for site/src/data/meta.json'
    );
    repo.write('other/meta.json', 'sentinel');
    expect(() => repo.sync()).toThrow('symlink');
    expect(repo.read('other/meta.json')).toBe('sentinel');
  });

  for (const blocker of ['parent', 'directory', 'symlink']) {
    test(`rejects a blocked destination (${blocker}) before touching versions`, () => {
      using repo = fixture();
      const dest = repo.path(`${data}/install.sh`);
      if (blocker === 'parent') {
        mkdirSync(repo.path('site/src'));
        repo.write(data, 'blocker');
      } else if (blocker === 'directory') {
        mkdirSync(dest, { recursive: true });
      } else {
        mkdirSync(repo.path(data), { recursive: true });
        symlinkSync(repo.path('install.sh'), dest);
      }
      utimesSync(repo.path('package.blood'), 1, 1);
      const before = repo.versions();
      for (const args of [['--check'], [], setVersion]) {
        expect(() => repo.sync(...args)).toThrow(
          /(?:Expected (?:directory|regular file)|symlink).*site\/src\/data/u
        );
      }
      expect(repo.versions()).toEqual(before);
      expect(statSync(repo.path('package.blood')).mtimeMs).toBe(1000);
      expect(existsSync(repo.path(`${data}/meta.json`))).toBe(false);
      if (blocker === 'symlink') {
        expect(readlinkSync(dest)).toBe(repo.path('install.sh'));
        expect(repo.read('install.sh')).toBe('#!/bin/sh\necho ok\n');
      }
    });
  }

  test.skipIf(process.getuid?.() === 0)(
    'a late write failure restores raw bytes and removes new files',
    () => {
      using repo = fixture();
      mkdirSync(repo.path(data), { recursive: true });
      const raw = Buffer.from([0x7b, 0xff, 0x7d]);
      const bench = repo.path(`${data}/benchmarks.json`);
      writeFileSync(bench, raw);
      repo.write(`${data}/install.sh`, 'readonly');
      chmodSync(repo.path(`${data}/install.sh`), 0o444);
      const before = repo.versions();
      expect(() => repo.sync(...setVersion)).toThrow(/EACCES/u);
      expect(repo.versions()).toEqual(before);
      expect(readFileSync(bench)).toEqual(raw);
      expect(existsSync(repo.path(`${data}/meta.json`))).toBe(false);
      expect(repo.read(`${data}/install.sh`)).toBe('readonly');
    }
  );
});
