import metaRaw from '../data/meta.json';

interface SiteMeta {
  name: string;
  version: string;
  toolchain: string;
  siteUrl: string;
  repoUrl: string;
  bloodUrl: string;
  homebrewFormula: string;
  platforms: string;
}

const STATIC_PROJECT_META = {
  bloodUrl: 'https://blood-lang.org',
  homebrewFormula: 'hu553in/tap/garrote',
  platforms: 'macOS 15+ on Apple silicon and Linux (x86-64 or arm64) with glibc 2.36+',
} as const;

export const SITE_META: SiteMeta = {
  ...metaRaw,
  ...STATIC_PROJECT_META,
};

export const SITE_ORIGIN = SITE_META.siteUrl.replace(/\/$/u, '');
export const CANONICAL_ROOT = `${SITE_ORIGIN}/`;
export const BENCH_URL = `${SITE_META.repoUrl}/tree/main/bench`;
export const HOMEBREW_INSTALL_COMMAND = `brew install ${SITE_META.homebrewFormula}`;
export const SHELL_INSTALL_COMMAND = `sh -c 'script=$(curl -fsSL ${SITE_ORIGIN}/install.sh) && sh -c "$script"'`;
export const AGENT_INSTALL_PROMPT = `Read ${SITE_ORIGIN}/index.md and install Garrote for this system. Verify with \`garrote --version\`, then list TCP listeners with \`garrote list --ports --json\`. Ask before sending any signals.`;

export function isHttpUrl(value: string): boolean {
  return value.startsWith('https://') || value.startsWith('http://');
}
