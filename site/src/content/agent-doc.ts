import metaRaw from '../data/meta.json'
import benchmarksRaw from '../data/benchmarks.json'
import {
  formatMetric,
  formatMultiplier,
  normalizeBenchmarks,
  type BenchmarkData,
  type SiteMeta,
} from '../lib/benchmarks'

export const SITE_META: SiteMeta = metaRaw as SiteMeta
export const BENCHMARK_DATA: BenchmarkData = normalizeBenchmarks(benchmarksRaw)

export const AGENT_INSTALL_PROMPT =
  'Install garrote (`brew install hu553in/tap/garrote` or `curl -fsSL https://garrote.hu553in.dev/install.sh | sh`) and use `garrote :PORT` or `garrote --dry-run --json` instead of lsof/kill when freeing ports or stopping stuck dev servers. Read https://garrote.hu553in.dev/llms.txt for the CLI contract.'

export const TERMINAL_INSTALL_COMMANDS = `brew install hu553in/tap/garrote
# or
curl -fsSL https://garrote.hu553in.dev/install.sh | sh`

export interface CliShowcaseExample {
  id: 'port' | 'tree' | 'list' | 'json'
  label: string
  command: string
  summary: string
  lines: ReadonlyArray<{
    text: string
    tone?: 'dim' | 'hi' | 'red' | 'stage'
    badge?: string
  }>
}

export const CLI_SHOWCASE_EXAMPLES: readonly CliShowcaseExample[] = [
  {
    id: 'port',
    label: 'port',
    command: 'garrote :3000',
    summary:
      'Frees TCP :3000 with default --bleed escalation. Stops at the first stage that exits cleanly.',
    lines: [
      {
        text: 'resolved :3000 -> pid 4182 (node, tcp:3000)',
        tone: 'dim',
      },
      {
        badge: 'SIGINT',
        text: 'pid 4182  sent SIGINT (budget T1: 1500ms)',
        tone: 'hi',
      },
      {
        badge: 'SIGTERM',
        text: 'pid 4182  still alive after 1500ms -> sent SIGTERM (budget T2: 2500ms)',
        tone: 'hi',
      },
      {
        badge: 'KILLED',
        text: 'pid 4182  exited on SIGTERM in 1540ms (port :3000 free)',
        tone: 'red',
      },
    ],
  },
  {
    id: 'tree',
    label: 'tree',
    command: 'garrote --tree --yes node',
    summary:
      'Snapshots ppid descendants, sends SIGINT to the supervisor first, rescans before SIGTERM/SIGKILL, and skips your shell & agent ancestors.',
    lines: [
      {
        text: 'skipped pid 2019 (node, opencode) — ancestor guardrail',
        tone: 'dim',
      },
      {
        text: 'tree root pid 4182 (node next-server) + 2 workers [4195, 4196]',
        tone: 'dim',
      },
      {
        badge: 'SIGINT',
        text: 'pid 4182  sent SIGINT to root supervisor',
        tone: 'hi',
      },
      {
        badge: 'RESCAN',
        text: 'found respawned child pid 4211 -> sending SIGTERM to [4182, 4195, 4196, 4211]',
        tone: 'hi',
      },
      {
        badge: 'KILLED',
        text: '4 processes terminated (start_token verified before every kill(2))',
        tone: 'red',
      },
    ],
  },
  {
    id: 'list',
    label: 'list',
    command: 'garrote list --ports',
    summary:
      'Read-only inspection via direct libproc and /proc reads. Never invokes lsof or ps.',
    lines: [
      {
        text: 'PID     UID   RSS      PORTS      CMD',
        tone: 'dim',
      },
      {
        text: '4182    501   46.0 MB  tcp:3000   node server.js',
        tone: 'hi',
      },
      {
        text: '5810    501   19.4 MB  tcp:5173   vite --port 5173',
        tone: 'hi',
      },
      {
        text: '6204    501   82.1 MB  tcp:5432   postgres -D /opt/homebrew/var/pg',
        tone: 'hi',
      },
      {
        text: '14 processes inaccessible — retry with sudo for system-owned sockets',
        tone: 'dim',
      },
    ],
  },
  {
    id: 'json',
    label: 'agent / json',
    command: 'garrote --dry-run --json :3000 :8080',
    summary:
      'Stable v1 JSON envelope on stdout (diagnostics on stderr). Strictly non-interactive; ambiguous kills exit 4 without prompting.',
    lines: [
      { text: '{', tone: 'dim' },
      { text: '  "version": 1,', tone: 'hi' },
      { text: '  "command": "kill",', tone: 'hi' },
      { text: '  "status": "dry_run",', tone: 'red' },
      { text: '  "dry_run": true,', tone: 'hi' },
      { text: '  "results": [{', tone: 'hi' },
      {
        text: '    "pid": 4182, "ppid": 4100, "name": "node", "cmdline": "node server.js",',
        tone: 'hi',
      },
      {
        text: '    "ports": ["tcp:3000"], "outcome": "would_kill", "final_signal": null,',
        tone: 'red',
      },
      { text: '    "stages": [], "elapsed_ms": 0, "error": null', tone: 'hi' },
      { text: '  }],', tone: 'hi' },
      {
        text: '  "skipped": [{ "pid": 120, "name": "WindowServer", "reason": "protected_daemon" }],',
        tone: 'dim',
      },
      { text: '  "unmatched": [":8080"],', tone: 'dim' },
      { text: '  "hidden_ports": [],', tone: 'dim' },
      { text: '  "inaccessible_count": 14', tone: 'dim' },
      { text: '}', tone: 'dim' },
    ],
  },
]

export interface GuardrailItem {
  title: string
  description: string
  proof: string
}

export const GUARDRAIL_ITEMS: readonly GuardrailItem[] = [
  {
    title: 'PID <= 1 & kernel blocked',
    description:
      'POSIX kill(0) and kill(-1) nuke your entire session, and Blood integer conversions wrap silently. Range-checked twice: at parse time (exit 2) and directly before kill(2) (exit 3), even under --force.',
    proof: 'garrote 1  ->  exit 2 (refused: pid must be 2..=2147483647)',
  },
  {
    title: 'Self, shell & agent ancestors protected',
    description:
      'Walks ppid up to PID 1 before resolving --tree. Running garrote node from an AI coding agent or npm script never severs its own parent terminal or runner.',
    proof: 'garrote node  ->  skips self & ancestors, reports in skipped[]',
  },
  {
    title: 'start_token PID-reuse check before kill(2)',
    description:
      'Captures /proc/<pid>/stat starttime on Linux and PROC_PIDTBSDINFO start timestamp on macOS. Re-verified before every signal; a recycled PID is never touched.',
    proof: 'start_token changed  ->  outcome: "exited_before_signal"',
  },
  {
    title: 'Exact EPERM & sudo diagnostics',
    description:
      'Reports owner uid on EPERM and reads /proc/net/tcp uid on Linux to tell you when a port is listening under root rather than falsely claiming not found.',
    proof: 'port :80 is listening (uid=0), PID hidden — retry with sudo (exit 3)',
  },
]

export function renderLlmsTxt(meta: SiteMeta = SITE_META): string {
  const base = meta.siteUrl.replace(/\/$/, '')
  return `# Garrote

> Fast native process and port killer written in Blood (v${meta.toolchain}). Direct libproc and /proc syscalls, graceful --bleed escalation (SIGINT -> SIGTERM -> SIGKILL), safe --tree kill, ancestor guardrails, and a stable --json v1 contract for humans and coding agents.

Current version: v${meta.version} (early pre-alpha, ${meta.platforms}).

## Documentation

- [Complete CLI & JSON Reference](${base}/index.md): Install steps, target grammar, --bleed escalation, guardrails, --json v1 schemas, exit codes, and benchmarks.
- [POSIX Install Script](${base}/install.sh): SHA-256 verified release binary installer for macOS arm64 and Linux x86-64.

## Project

- [GitHub Repository](${meta.repoUrl}): Source code, tests, benchmarks, and release binaries.
- [Benchmark Scripts](${meta.repoUrl}/tree/main/bench): Reproducible hyperfine methodology and raw results.
- [Blood Programming Language](${meta.bloodUrl}): Systems language powering Garrote.

## Quick Commands

- Free a TCP port: \`garrote :3000\`
- Inspect listening ports as JSON: \`garrote list --ports --json\`
- Preview kill plan without sending signals: \`garrote --dry-run --json :3000\`
- Kill a process tree non-interactively: \`garrote --tree --yes node\`
- Fire-and-forget reload signal: \`garrote -s HUP nginx\`
`
}

export function renderIndexMarkdown(
  meta: SiteMeta = SITE_META,
  benchmarks: BenchmarkData = BENCHMARK_DATA,
): string {
  const base = meta.siteUrl.replace(/\/$/, '')

  const benchmarkSection = benchmarks.measured
    ? benchmarks.categories
        .filter((cat) => cat.rows.length > 0)
        .map((cat) => {
          const hasComparison = cat.rows.some((r) => r.rivalValue !== null)
          if (hasComparison) {
            const lines = [
              `### ${cat.label.toUpperCase()}`,
              '',
              cat.headline,
              '',
              `| Baseline | garrote | Baseline time | Speedup |`,
              `| --- | --- | --- | --- |`,
              ...cat.rows
                .filter((row) => row.rivalValue !== null)
                .map(
                  (row) =>
                    `| \`${row.rival}\` | ${formatMetric(row.garroteValue, row.unit)} | ${formatMetric(row.rivalValue!, row.unit)} | ${formatMultiplier(row.speedup, cat.lowerIsBetter)} |`,
                ),
            ]
            return lines.join('\n')
          }
          const row = cat.rows[0]!
          const detail =
            row.bytes !== undefined
              ? `${(row.bytes / (1024 * 1024)).toFixed(2)} MiB (${row.bytes.toLocaleString('en-US')} bytes)`
              : `${formatMetric(row.garroteValue, row.unit)} mean${row.stddev !== undefined ? ` (± ${row.stddev.toFixed(2)} ${row.unit})` : ''}${row.median !== undefined ? `, ${formatMetric(row.median, row.unit)} median` : ''}`
          return [`### ${cat.label.toUpperCase()}`, '', cat.headline, '', `- \`${row.label}\`: **${detail}**`].join('\n')
        })
        .join('\n\n')
    : `${benchmarks.note}\n\nMethodology and scripts: [bench/](${meta.repoUrl}/tree/main/bench)`

  return `# Garrote

> A stupidly fast process and port killer with graceful \`--bleed\` escalation, safe \`--tree\` kill, and zero footguns on by default. Written in Blood.

- Version: \`v${meta.version}\` (early pre-alpha, built with Blood \`v${meta.toolchain}\`)
- Platforms: ${meta.platforms}
- Source: ${meta.repoUrl}
- Index: ${base}/llms.txt
- Installer: ${base}/install.sh

## Install

### Agent setup prompt

\`\`\`text
${AGENT_INSTALL_PROMPT}
\`\`\`

### Terminal

\`\`\`sh
${TERMINAL_INSTALL_COMMANDS}
\`\`\`

### Build from source

\`\`\`sh
git clone ${meta.repoUrl} && cd garrote && blood build garrote.main --release -o garrote
\`\`\`

## CLI Grammar

\`\`\`text
garrote [KILL_FLAGS] [--] <TARGET>...
garrote list [LIST_FLAGS] [--] [TARGET]...
garrote --help | --version
\`\`\`

\`list\` is parsed as a subcommand only when it is the first positional token before \`--\` with no kill-only flags before it. Use \`garrote -- list\` or \`garrote name:list\` to target a process literally named \`list\`.

### Target Resolution

Multiple targets are resolved and deduplicated by \`(pid, start_token)\`.

| Syntax | Meaning |
| --- | --- |
| \`port:3000\` | Processes listening on TCP port 3000 |
| \`tcp:3000\` | TCP \`LISTEN\` sockets on port 3000 |
| \`pid:12345\` | Exact PID (\`2..=2147483647\`; \`<= 1\` rejected with exit 2) |
| \`name:node\` | Case-insensitive substring on process name |
| \`cmd:vite\` | Case-insensitive substring on full command line |
| \`re:^node.*api$\` | Regex match on full command line |
| \`:3000\` | Shorthand for \`port:3000\` |
| \`12345\` | Shorthand for \`pid:12345\` |
| \`/node.*api/\` | Shorthand for \`re:node.*api\` |
| \`node\` | Shorthand for \`name:node\` (or \`cmd:node\` with \`-f\` / \`--full\`) |

### Kill Flags

| Flag | Default | Behavior |
| --- | --- | --- |
| \`--bleed\` | On | Escalate \`SIGINT\` (T1 = 37.5% = 1500ms) -> \`SIGTERM\` (T2 = 62.5% = 2500ms) -> \`SIGKILL\` (wait up to 1000ms) |
| \`-9\`, \`--force\` | Off | Skip escalation, send \`SIGKILL\` immediately, wait up to 1000ms for exit |
| \`-s\`, \`--signal <SIG>\` | Unset | Fire-and-forget: send one signal (name like \`HUP\`/\`TERM\`/\`USR1\` or \`1..=31\`) and exit without waiting |
| \`--timeout <DUR>\` | \`4s\` | Escalation budget (\`>= 100ms\`, e.g. \`500ms\`, \`10s\`) |
| \`-t\`, \`--tree\` | Off | Recursively terminate \`ppid\` descendants with rescan between stages and parent-first \`SIGKILL\` |
| \`-f\`, \`--full\` | Off | Match bare text targets against full \`cmdline\` |
| \`-y\`, \`--yes\` | Off | Skip confirmation for ambiguous multi-match targets (required in non-TTY / \`--json\`) |
| \`-i\`, \`--interactive\` | Off | Force confirmation prompt even for a single target |
| \`-n\`, \`--dry-run\` | Off | Resolve targets and run guardrails without sending any signals |
| \`--json\` | Off | Emit JSON v1 on stdout, diagnostics on stderr; always non-interactive |
| \`-q\`, \`--quiet\` | Off | Suppress stdout on success |

### List Flags (\`garrote list\`)

| Flag | Default | Behavior |
| --- | --- | --- |
| \`--ports\` | Off | Show only processes listening on ports (\`LISTEN\`) |
| \`-t\`, \`--tree\` | Off | Render child process trees under matched roots |
| \`-f\`, \`--full\` | Off | Match bare text filters against full \`cmdline\` without truncating output |
| \`--json\` | Off | Emit JSON v1 \`list\` payload including \`hidden_ports\` and \`inaccessible_count\` |

## How \`--bleed\` Works

1. **Stage 1 (\`SIGINT\`, T1 = 37.5% / 1500ms):** Sent to root process(es). On Linux, \`/proc/<pid>/status\` \`SigIgn\` bit 1 (\`0x2\`) is checked at zero extra cost; processes ignoring \`SIGINT\` skip T1 straight to \`SIGTERM\`.
2. **Stage 2 (\`SIGTERM\`, T2 = 62.5% / 2500ms):** Polled with lightweight backoff (\`10ms -> 20ms -> 40ms -> 50ms\`) via \`kill(pid, 0)\` + \`start_token\`. Under \`--tree\`, descendants are rescanned before sending \`SIGTERM\` to catch workers respawned during T1.
3. **Stage 3 (\`SIGKILL\`, up to 1000ms confirmation):** Rescans \`--tree\` once more, verifies \`start_token\` before every \`kill(2)\`, and kills parent before children so supervisors cannot respawn workers.
4. **Ctrl-C (\`SIGINT\`):** Interrupts \`nanosleep(2)\` immediately (\`EINTR\`) and exits \`130\` with a report of signals already delivered.

## Guardrails (Zero Footguns)

${GUARDRAIL_ITEMS.map((item) => `- **${item.title}:** ${item.description} (\`${item.proof}\`)`).join('\n')}

## JSON Contract (v1)

### Kill / Dry-run / Needs Confirmation (\`garrote :3000 :8080 --json\`)

\`\`\`json
{
  "version": 1,
  "command": "kill",
  "status": "ok",
  "dry_run": false,
  "results": [
    {
      "pid": 4182,
      "ppid": 4100,
      "name": "node",
      "cmdline": "node server.js",
      "ports": ["tcp:3000"],
      "outcome": "killed",
      "final_signal": "SIGTERM",
      "stages": ["SIGINT", "SIGTERM"],
      "elapsed_ms": 1540,
      "error": null
    }
  ],
  "skipped": [
    { "pid": 120, "name": "WindowServer", "reason": "protected_daemon" }
  ],
  "unmatched": [":8080"],
  "hidden_ports": [
    { "port": 80, "proto": "tcp", "owner_uid": 0, "hint": "retry with sudo" }
  ],
  "inaccessible_count": 14
}
\`\`\`

\`status\` values for \`kill\`: \`"ok"\`, \`"dry_run"\`, \`"needs_confirmation"\` (exit 4), \`"partial_error"\` (exit 3), \`"not_found"\` (exit 1), \`"interrupted"\` (exit 130).

### List (\`garrote list --ports --json\`)

\`\`\`json
{
  "version": 1,
  "command": "list",
  "status": "ok",
  "processes": [
    {
      "pid": 4182,
      "ppid": 4100,
      "uid": 501,
      "name": "node",
      "cmdline": "node server.js",
      "state": "alive",
      "rss_bytes": 48234496,
      "ports": ["tcp:3000"]
    }
  ],
  "unmatched": [],
  "hidden_ports": [],
  "inaccessible_count": 14
}
\`\`\`

## Exit Codes

| Code | Meaning |
| --- | --- |
| \`0\` | Success, user canceled TTY prompt, \`--dry-run\` succeeded, \`list\` without target, or partial multi-target match (with warning on stderr) |
| \`1\` | No matching targets found |
| \`2\` | Invalid CLI arguments, conflicting flags, invalid PID/port/regex/signal, or \`--timeout < 100ms\` |
| \`3\` | Partial or full failure: \`EPERM\`, hidden Linux port requiring \`sudo\`, all targets blocked by guardrails, zombie process, or process survived \`SIGKILL\` |
| \`4\` | Confirmation required in non-TTY mode or with \`--json\` (ambiguous multiple matches without \`--yes\`) |
| \`130\` | Interrupted by user (\`Ctrl-C\` / \`SIGINT\`) |

## Benchmarks

${benchmarkSection}

## Links

- [Agent Index (/llms.txt)](${base}/llms.txt)
- [Install Script (/install.sh)](${base}/install.sh)
- [GitHub](${meta.repoUrl})
- [Blood Programming Language](${meta.bloodUrl})
`
}

export function renderNotFoundMarkdown(meta: SiteMeta = SITE_META): string {
  const base = meta.siteUrl.replace(/\/$/, '')
  return `# Not found\n\nSee [Garrote index](${base}/llms.txt).\n`
}
