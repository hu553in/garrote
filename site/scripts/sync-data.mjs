import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoDir = resolve(siteDir, '..')
const dataDir = resolve(siteDir, 'src/data')

mkdirSync(dataDir, { recursive: true })

function parsePackageBlood(source) {
  const matchField = (field) => {
    const match = source.match(new RegExp(`\\b${field}:\\s*"([^"]+)"`))
    return match ? match[1] : null
  }
  return {
    name: matchField('name') ?? 'garrote',
    version: matchField('version') ?? '0.1.0',
    toolchain: matchField('toolchain') ?? '0.0.22',
  }
}

const packageBloodPath = resolve(repoDir, 'package.blood')
if (existsSync(packageBloodPath)) {
  const parsed = parsePackageBlood(readFileSync(packageBloodPath, 'utf8'))
  const metaPath = resolve(dataDir, 'meta.json')
  const existing = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {}
  const nextMeta = {
    name: parsed.name,
    version: parsed.version,
    toolchain: parsed.toolchain,
    siteUrl: existing.siteUrl ?? 'https://garrote.hu553in.dev',
    repoUrl: existing.repoUrl ?? 'https://github.com/hu553in/garrote',
    bloodUrl: existing.bloodUrl ?? 'https://blood-lang.org',
    homebrewFormula: existing.homebrewFormula ?? 'hu553in/tap/garrote',
    platforms: existing.platforms ?? 'macOS 15+ arm64 and Linux x86-64',
  }
  writeFileSync(metaPath, `${JSON.stringify(nextMeta, null, 2)}\n`, 'utf8')
}

const benchSource = resolve(repoDir, 'bench/results.json')
const benchDest = resolve(dataDir, 'benchmarks.json')
if (existsSync(benchSource)) {
  copyFileSync(benchSource, benchDest)
}

const installSource = resolve(repoDir, 'install.sh')
const installDest = resolve(dataDir, 'install.sh')
if (existsSync(installSource)) {
  copyFileSync(installSource, installDest)
}
