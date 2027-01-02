import { renderBenchmarksMarkdown } from '../lib/benchmarks';
import {
  BENCH_URL,
  HOMEBREW_INSTALL_COMMAND,
  SHELL_INSTALL_COMMAND,
  SITE_META,
  SITE_ORIGIN,
} from './meta';
import {
  BENCHMARK_DATA,
  BLEED_CTRL_C_NOTE,
  BLEED_STAGE_STEPS,
  GUARDRAIL_ITEMS,
} from './site-content';

function renderLlmsTxt(): string {
  return `# Garrote

> Garrote finds and stops processes by TCP or UDP port, PID, name, command line, or regex. Use \`--dry-run\` to preview matches and \`--json\` for JSON v1.

Version v${SITE_META.version}, pre-alpha (expect bugs), targeting ${SITE_META.platforms}.

Quick commands:
- Free a TCP port: \`garrote :3000\`
- Inspect a local UDP port: \`garrote list udp:9000\`
- Include local TCP ESTABLISHED and CLOSE_WAIT sockets: \`garrote --include-connected :3000\`
- Inspect listening ports as JSON: \`garrote list --ports --json\`
- Trace a listener to its parent processes: \`garrote list --ancestors :3000\`
- Preview kill plan without sending signals: \`garrote --dry-run --json :3000\`
- Preview a listener and its descendants: \`garrote --tree --dry-run :3000\`
- Send a reload signal to a PID without waiting: \`garrote -s HUP pid:12345\`
- Resume a stopped listener on a port: \`garrote -s CONT :3000\`

## Documentation

- [Complete CLI and JSON reference](${SITE_ORIGIN}/index.md): Install steps, target grammar, --bleed escalation, guardrails, --json v1 schemas, exit codes, and benchmarks.
- [POSIX install script](${SITE_ORIGIN}/install.sh): SHA-256 verified release binary installer for ${SITE_META.platforms}.

## Project

- [GitHub repository](${SITE_META.repoUrl}): Source code, tests, benchmarks, and release binaries.
- [Benchmark scripts](${BENCH_URL}): Hyperfine scripts and benchmark summaries.
- [Blood](${SITE_META.bloodUrl}): Systems language Garrote is written in.
`;
}

function renderIndexMarkdown(): string {
  const benchmarkSection = renderBenchmarksMarkdown(BENCHMARK_DATA, BENCH_URL);

  return `# Garrote

> Garrote is a native process and port killer for macOS and Linux written in [Blood](${SITE_META.bloodUrl}).

- Version: \`v${SITE_META.version}\`, pre-alpha (expect bugs), built with Blood \`v${SITE_META.toolchain}\`
- Platforms: ${SITE_META.platforms}
- Source: ${SITE_META.repoUrl}
- Index: ${SITE_ORIGIN}/llms.txt
- Installer: ${SITE_ORIGIN}/install.sh

## Install

### Homebrew

\`\`\`bash
${HOMEBREW_INSTALL_COMMAND}
\`\`\`

### Shell installer

\`\`\`bash
${SHELL_INSTALL_COMMAND}
\`\`\`

The installer checks the archive checksum and runs \`garrote --version\` before replacing \`~/.local/bin/garrote\`. It saves the archive's license files in \`garrote.LICENSE\` next to the executable. Set \`GARROTE_INSTALL_DIR\` to choose another directory or \`GARROTE_VERSION=vX.Y.Z\` to pin a release.

### Build from source

Install Make, Clang, and Blood \`v${SITE_META.toolchain}\`. On Linux, use Clang 18 or newer on arm64 (16 or newer on x86-64) and install \`lld\` for link-time optimization. On macOS, use Apple Clang 17 or newer.

\`\`\`bash
git clone ${SITE_META.repoUrl}
cd garrote
blood pkg fetch
make build-blood
./garrote --version
\`\`\`

Use \`./garrote\` in this directory or copy the binary to a directory on your \`PATH\` to run \`garrote\` from anywhere.

For a static Linux release build on Ubuntu, install \`musl-dev\` and \`gcc\` and run \`make build-blood MUSL=1\`.

### Shell completions

Homebrew installs completions for Bash, Zsh, and Fish. With other install methods, \`garrote --completions\` writes the script for the specified shell to stdout. See the [shell setup instructions](${SITE_META.repoUrl}#shell-completions).

## CLI grammar

\`\`\`text
garrote [KILL_FLAGS] [--] <TARGET>...
garrote list [LIST_FLAGS] [--] [TARGET]...
garrote --completions bash|zsh|fish
garrote -h | --help | -V | --version
\`\`\`

Garrote parses \`list\` as a subcommand in the first positional argument unless preceded by \`--\`. After another target or \`--\`, \`list\` matches process names by default and full command lines with \`--full\`. Use \`garrote -- list\`, \`garrote -9 -- list\`, or \`garrote name:list\` to target that name explicitly.

### Target resolution

Garrote counts each eligible process once by \`(pid, start_token)\` before \`--tree\` adds descendants. Port targets always refer to the local end of a socket.

On macOS, a port with no visible match may belong to a process Garrote cannot inspect. On Linux, Garrote searches sockets in its own network namespace, even as root. If Docker maps host port \`8080\` to container port \`3000\`, run \`garrote list :3000\` inside the container. A host lookup for \`:8080\` may find a proxy or no listener.

When stopping processes, Garrote asks for confirmation if a name, command line, or regex matches several eligible processes. With \`udp:<port>\` or \`--include-connected\`, it asks if the entire command matches more than one eligible process directly. Plain TCP targets can stop multiple listeners without prompting.

Use \`--yes\` to confirm all matches. If confirmation is required without a TTY or with \`--json\`, Garrote exits \`4\` without sending signals. A dry run never prompts.

After confirmation, Garrote rechecks port ownership using the same protocol and socket states. If a running process no longer matches any of its selected ports, Garrote skips it and exits \`3\` unless another target or a confirmed tree also selects it. If the process has already exited, Garrote exits \`0\` unless another error occurred. A new port owner doesn't inherit the selection.

| Syntax | Shorthand | Meaning |
| --- | --- | --- |
| \`port:3000\`, \`tcp:3000\` | \`:3000\` | Processes listening on TCP port 3000 (\`LISTEN\`). Add \`--include-connected\` to also match local \`ESTABLISHED\` and \`CLOSE_WAIT\` sockets. |
| \`udp:9000\` | None | Processes with a bound or connected socket on local UDP port 9000 (IPv4 or IPv6). |
| \`pid:12345\` | \`12345\` | Exact PID from \`2\` to \`2147483647\`. PID \`<= 1\` exits \`2\`. |
| \`name:node\` | \`node\` | Case-insensitive substring on process name (bare text switches to \`cmdline\` with \`-f\` or \`--full\`) |
| \`cmd:vite\` | None | Case-insensitive substring on full command line |
| \`re:^node.*api$\` | \`/^node.*api$/\` | Regex match on full command line |

### Kill flags

| Flag | Default | Behavior |
| --- | --- | --- |
| \`--bleed\` | On | Escalate \`SIGINT\` (1500ms, 37.5%), then \`SIGTERM\` (2500ms, 62.5%), then \`SIGKILL\` with up to a 1000ms exit wait |
| \`-9\`, \`--force\` | Off | Skip escalation, send \`SIGKILL\` immediately, wait up to 1000ms for exit |
| \`-s\`, \`--signal <SIG>\` | Unset | Send one signal (\`HUP\`, \`INT\`, \`QUIT\`, \`KILL\`, \`USR1\`, \`USR2\`, \`TERM\`, \`STOP\`, \`CONT\`, \`TSTP\`, optional \`SIG\` prefix, or \`1..31\`) and exit without waiting |
| \`--timeout <DUR>\` | \`4s\` | Escalation budget from \`100ms\` to \`24h\`, such as \`500ms\`, \`10s\`, or \`1m\` |
| \`--include-connected\` | Off | Also match local TCP \`ESTABLISHED\` and \`CLOSE_WAIT\` sockets on targeted TCP ports. Requires an explicit TCP port target. |
| \`-t\`, \`--tree\` | Off | Include \`ppid\` descendants recursively (with stage rescans under \`--bleed\` and parent-first \`SIGKILL\`). Selecting numbered rows at a TTY prompt disables further descendant expansion. |
| \`-f\`, \`--full\` | Off | Match bare text targets against full \`cmdline\` and disable output truncation |
| \`-y\`, \`--yes\` | Off | Confirm all matches without prompting |
| \`-i\`, \`--interactive\` | Off | Prompt even for one match. Exits \`4\` without a TTY. A failed refresh after confirmation exits \`3\` without sending signals. |
| \`-n\`, \`--dry-run\` | Off | Resolve targets and run guardrails without sending any signals |
| \`--json\` | Off | Emit JSON v1 (including errors, warnings, and metadata) on stdout. Always non-interactive. |
| \`-q\`, \`--quiet\` | Off | Suppress stdout result lines |
| \`-h\`, \`--help\` | Off | Print usage and exit \`0\` |
| \`-V\`, \`--version\` | Off | Print \`garrote ${SITE_META.version}\` and exit \`0\` |

The following flag combinations exit \`2\`.

- \`--bleed\`, \`-9\` or \`--force\`, and \`-s\` or \`--signal\` are mutually exclusive. \`--timeout\` only applies to \`--bleed\`.
- \`--include-connected\` requires at least one explicit TCP port target (\`:N\`, \`port:N\`, or \`tcp:N\`) on both kill and \`list\`.
- \`-y\` or \`--yes\` conflicts with \`-i\` or \`--interactive\`.
- \`--json\` conflicts with \`-i\` or \`--interactive\` and \`-q\` or \`--quiet\`.

### List flags

| Flag | Default | Behavior |
| --- | --- | --- |
| \`--ports\` | Off | Match only port owners. By default, \`list --ports\` shows TCP listeners. |
| \`--include-connected\` | Off | Also match local TCP \`ESTABLISHED\` and \`CLOSE_WAIT\` sockets on targeted TCP ports. Accepted before or after \`list\`. |
| \`-t\`, \`--tree\` | Off | Render the full process tree, or descendant subtrees under matched targets |
| \`--ancestors\` | Off | Show direct matches and their visible parents. Requires a target or \`--ports\`. Conflicts with \`--tree\` and \`--json\`. |
| \`-f\`, \`--full\` | Off | Match bare text filters against full \`cmdline\` and disable output truncation |
| \`--json\` | Off | Emit JSON v1 \`list\` payload including \`hidden_ports\` and \`inaccessible_count\` |

In \`--ancestors\` output, \`ROLE\` distinguishes direct matches (\`match\`) from context (\`parent\`). Shared parents appear once, even if they own no ports.

## How \`--bleed\` works

${BLEED_STAGE_STEPS.filter(step => step.id !== 'token')
  .map(step => `- **${step.headline}** ${step.detail}`)
  .join('\n')}
- **Ctrl-C.** ${BLEED_CTRL_C_NOTE}

## Guardrails

${GUARDRAIL_ITEMS.map(item => `- **${item.title}.** ${item.description} Example: \`${item.proof}\`.`).join('\n')}

If the parent chain is incomplete, Garrote blocks potential ancestors with \`blocked_guardrail\`. Linux start times are monotonic, so targets newer than the oldest process in the visible chain remain eligible. On macOS, a broken chain blocks all signals.

The daemon check covers \`WindowServer\`, \`loginwindow\`, \`kernel_task\`, \`coreaudiod\`, and \`opendirectoryd\` on macOS, and \`systemd-journald\`, \`systemd-journal\`, \`dbus-daemon\`, \`sshd\`, \`sshd-session\`, and \`sshd-auth\` on Linux. Before the first signal, protected matches appear in \`skipped[]\`. If a process becomes protected after a signal, its result is \`blocked_guardrail\`.

Garrote reports the owner UID on \`EPERM\`. Linux can also report an open TCP or UDP port without a visible PID in \`hidden_ports[]\`. A process that Garrote cannot inspect during discovery can be absent from matches. The diagnostic \`inaccessible_count\` alone does not change the exit code. With no targets, \`garrote list --ports\` can return \`0\` even with hidden listeners. If you need elevated access and sudo cannot find Garrote, use its full path. Review the matches with \`--dry-run\` first.

## JSON v1 contract

### Kill, dry-run, and needs confirmation

Example: \`garrote :3000 :8080 --json\`.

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
  "skipped": [],
  "unmatched": [":8080"],
  "hidden_ports": [],
  "inaccessible_count": 14
}
\`\`\`

\`results[].outcome\` values:
- Non-error outcomes: \`"killed"\`, \`"signal_sent"\`, \`"would_kill"\`, \`"needs_confirmation"\`, \`"exited_before_signal"\`, \`"interrupted"\`.
- Error outcomes: \`"permission_denied"\`, \`"blocked_guardrail"\`, \`"zombie"\`, \`"survived_sigkill"\`, \`"signal_failed"\`.
- \`ports[]\` entries (on both \`kill\` and \`list\`): \`"tcp:<port>"\` or \`"udp:<port>"\`. Garrote shows visible TCP listeners. It adds UDP and connected TCP ports only when explicitly targeted.
- \`skipped[]\` entries: \`{"pid": number, "name": string, "reason": "self" | "ancestor" | "protected_daemon"}\`.
- \`hidden_ports[]\` entries: \`{"port": number, "proto": "tcp" | "udp", "owner_uid": number, "hint": string}\`.

\`status\` precedence for \`kill\`:
1. \`"interrupted"\` (exit \`130\`) when \`SIGINT\` arrives during target resolution or signal execution (\`SIGINT\` during a TTY confirmation prompt also exits \`130\` without JSON output).
2. \`"partial_error"\` (exit \`3\`) with empty arrays if initial process enumeration fails. A failed rescan during \`--bleed\` marks affected targets \`"blocked_guardrail"\` and follows rule 7.
3. \`"not_found"\` (exit \`1\`) when nothing matched and no blocked, skipped, or hidden-port entries exist.
4. \`"partial_error"\` (exit \`3\`) when zero killable targets remain because all matches were blocked, zombies, skipped, or hidden ports.
5. Under \`--dry-run\`, which bypasses confirmation, \`"partial_error"\` (exit \`3\`) when \`hidden_ports\` or error results exist, otherwise \`"dry_run"\` (exit \`0\`).
6. \`"needs_confirmation"\` (exit \`4\`) when [target resolution](#target-resolution) requires confirmation and \`--yes\` is absent. This takes precedence over hidden ports and per-target errors. No signals are sent.
7. After execution, \`"partial_error"\` (exit \`3\`) when \`hidden_ports\` is non-empty or any result has an error \`outcome\`. Otherwise \`"ok"\` (exit \`0\`). Skipped guardrailed matches, such as \`ancestor\` or \`protected_daemon\`, appear in \`skipped\`.

### List

Example: \`garrote list --ports --json\`.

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

\`list\` \`status\` values:
- \`"ok"\` (exit \`0\`)
- \`"not_found"\` (exit \`1\`) when targets were given and nothing matched
- \`"partial_error"\` (exit \`3\`) when process enumeration fails (empty arrays) or when targets hit \`hidden_ports\`
- \`"interrupted"\` (exit \`130\`)

\`processes[].state\` values: \`"alive"\`, \`"zombie"\`, \`"stopped"\`, \`"other"\`.

### CLI error

Example: \`garrote --json 1\` (exit \`2\`).

\`\`\`json
{
  "version": 1,
  "command": "error",
  "status": "invalid_args",
  "error": "refused pid '1': must be in range 2..2147483647"
}
\`\`\`

## Exit codes

| Code | Meaning |
| --- | --- |
| \`0\` | Success, \`--dry-run\` ok, canceled TTY prompt (\`n\`, empty Enter, or \`Ctrl-D\`), \`list\` without targets, or partial multi-target match (stderr warning in text mode, \`unmatched[]\` in \`--json\` mode) |
| \`1\` | No matching targets found |
| \`2\` | Missing or invalid CLI arguments, conflicting flags, \`--include-connected\` without an explicit TCP port target, invalid PID, port, regex, or signal, or \`--timeout\` outside \`100ms\` to \`24h\` |
| \`3\` | Process enumeration failed, a targeted Linux port had a hidden PID, all matches were skipped, or a target was blocked, already a zombie, denied permission, failed to receive a signal, or survived \`SIGKILL\`. TTY and stdout errors also exit \`3\`, except for broken pipes (\`EPIPE\`). |
| \`4\` | Confirmation required without a TTY or in JSON mode. See [Target resolution](#target-resolution) and [Kill flags](#kill-flags). |
| \`130\` | Interrupted by user (\`Ctrl-C\`, \`SIGINT\`) |

## Benchmarks

${benchmarkSection}
`;
}

export const INDEX_MARKDOWN = renderIndexMarkdown();
export const LLMS_TXT = renderLlmsTxt();
export const NOT_FOUND_MARKDOWN = `# Not found\n\nSee [Garrote index](${SITE_ORIGIN}/llms.txt).\n`;
