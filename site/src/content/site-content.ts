import benchmarksRaw from '../data/benchmarks.json';
import { type BenchmarkData, normalizeBenchmarks } from '../lib/benchmarks';
import { SITE_META } from './meta';

export const BENCHMARK_DATA: BenchmarkData = normalizeBenchmarks(benchmarksRaw, {
  toolchain: SITE_META.toolchain,
  version: SITE_META.version,
});

export const BLEED_STEPS = [
  {
    id: 'all',
    label: 'overview',
    headline: 'Default 4s --bleed budget.',
    detail:
      'Garrote waits up to 1500ms after SIGINT and 2500ms after SIGTERM. If the process is still running, it sends SIGKILL and waits up to 1000ms more.',
  },
  {
    id: 't1',
    label: 'T1 SIGINT',
    headline: 'Stage 1, 0 to 1500ms.',
    detail:
      'Garrote sends SIGINT to matched roots and checks for exit at intervals of 10ms, 20ms, 40ms, then 50ms.',
  },
  {
    id: 'sigign',
    label: 'SigIgn skip',
    headline: 'SigIgn skip.',
    detail:
      'If a root ignores SIGINT, Garrote starts its tree with SIGTERM and waits up to 2500ms. It reads SigIgn on Linux and p_sigignore on macOS.',
  },
  {
    id: 't2',
    label: 'T2 SIGTERM',
    headline: 'Stage 2, 2500ms budget.',
    detail:
      'Garrote sends SIGTERM to the remaining processes. With --tree, it first checks active branches for new workers.',
  },
  {
    id: 'kill',
    label: 'SIGKILL',
    headline: 'Stage 3, up to 1000ms more.',
    detail:
      'Garrote sends SIGKILL to survivors. With --tree, it checks active branches again and signals parents before their children. A supervisor outside the tree can still restart them.',
  },
  {
    id: 'token',
    label: 'start_token',
    headline: 'PID-reuse guard.',
    detail:
      'Before each signal, Garrote checks the start time in /proc/<pid>/stat on Linux or kinfo_proc on macOS. A different timestamp means the PID now belongs to another process. On Linux kernels with pidfd support, the signal can reach only the process it checked.',
  },
] as const;

export type BleedStepId = (typeof BLEED_STEPS)[number]['id'];
export type BleedStageStepId = Exclude<BleedStepId, 'all'>;

export const BLEED_STAGE_STEPS = BLEED_STEPS.filter(step => step.id !== 'all');

export const BLEED_CTRL_C_NOTE =
  'Interrupts waits immediately, reports signals already sent, and exits 130.';

interface CliShowcaseExample {
  id: 'port' | 'tree' | 'list' | 'json';
  label: string;
  command: string;
  summary: string;
  lines: ReadonlyArray<{
    text: string;
    tone?: 'dim' | 'red';
  }>;
}

export const CLI_SHOWCASE_EXAMPLES: readonly CliShowcaseExample[] = [
  {
    id: 'port',
    label: 'port',
    command: 'garrote :3000',
    summary: 'Use :3000 for TCP listeners or udp:9000 for UDP sockets.',
    lines: [
      {
        text: 'killed pid 4182 (node) via SIGINT in 12ms [tcp:3000]',
        tone: 'red',
      },
    ],
  },
  {
    id: 'tree',
    label: 'tree',
    command: 'garrote --tree :3000',
    summary:
      'Stops TCP listeners on port 3000 and their descendants. Use --dry-run to preview the tree.',
    lines: [
      {
        text: 'killed pid 4182 (node) via SIGTERM in 1540ms [tcp:3000]',
        tone: 'red',
      },
      {
        text: 'killed pid 4195 (node) via SIGTERM in 1552ms',
      },
      {
        text: 'killed pid 4196 (node) via SIGTERM in 1554ms',
      },
      {
        text: 'killed pid 4211 (node) via SIGTERM in 1560ms',
      },
    ],
  },
  {
    id: 'list',
    label: 'list',
    command: 'garrote list --include-connected :3000 udp:9000',
    summary:
      'On TCP port 3000, list the listener and connections in ESTABLISHED or CLOSE_WAIT. On UDP port 9000, find the metrics collector.',
    lines: [
      {
        text: '    PID |    PPID |   UID |    RSS | PORTS        | CMD',
        tone: 'dim',
      },
      {
        text: '   4182 |    4100 |   501 |    46M | tcp:3000     | node server.js',
      },
      {
        text: '   4195 |    4182 |   501 |    19M | tcp:3000     | node worker.js',
      },
      {
        text: '   6204 |       1 |   501 |     8M | udp:9000     | metricsd',
      },
    ],
  },
  {
    id: 'json',
    label: 'json',
    command: 'garrote --dry-run --json :3000 :8080',
    summary:
      'Port 3000 has a listener. Port 8080 appears in unmatched. The dry run sends no signals.',
    lines: [
      { text: '{', tone: 'dim' },
      { text: '  "version": 1,' },
      { text: '  "command": "kill",' },
      { text: '  "status": "dry_run",', tone: 'red' },
      { text: '  "dry_run": true,' },
      { text: '  "results": [{' },
      {
        text: '    "pid": 4182, "ppid": 4100, "name": "node", "cmdline": "node server.js",',
      },
      {
        text: '    "ports": ["tcp:3000"], "outcome": "would_kill", "final_signal": null,',
        tone: 'red',
      },
      { text: '    "stages": [], "elapsed_ms": 0, "error": null' },
      { text: '  }],' },
      { text: '  "skipped": [],', tone: 'dim' },
      { text: '  "unmatched": [":8080"],', tone: 'dim' },
      { text: '  "hidden_ports": [],', tone: 'dim' },
      { text: '  "inaccessible_count": 14', tone: 'dim' },
      { text: '}', tone: 'dim' },
    ],
  },
];

interface GuardrailItem {
  title: string;
  description: string;
  proof: string;
}

export const GUARDRAIL_ITEMS: readonly GuardrailItem[] = [
  {
    title: 'PID 0, PID 1, and kernel threads',
    description:
      'Garrote rejects PID arguments below 2 and checks the PID again before signaling. It excludes Linux kernel threads and macOS PID 0 from discovery.',
    proof: "garrote 1  ->  exit 2 (refused pid '1': must be in range 2..2147483647)",
  },
  {
    title: 'The calling shell and its ancestors',
    description:
      'Garrote skips itself and its ancestors when matching by name, command line, regex, or port. Targeting one by PID fails with exit 3.',
    proof: 'garrote --dry-run --json node  ->  skips matching ancestors, reports in skipped[]',
  },
  {
    title: 'PID reuse',
    description:
      'Garrote records the start time (start_token) at discovery and checks it before every signal. A mismatched timestamp stops the signal. On Linux kernels with pidfd support, the signal goes through a pidfd, so it can reach only the process that was checked. On macOS and older kernels, a tiny gap remains between the check and the signal.',
    proof: 'start_token changed before first signal  ->  outcome: "exited_before_signal"',
  },
  {
    title: 'Protected system daemons',
    description:
      'Garrote skips WindowServer on macOS and sshd on Linux, even with --force. Only an explicit PID overrides the daemon check.',
    proof: 'garrote --dry-run --json name:sshd  ->  skipped[].reason = "protected_daemon" (Linux)',
  },
];
