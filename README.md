# Garrote 🩸

[![CI](https://github.com/hu553in/garrote/actions/workflows/ci.yml/badge.svg)](https://github.com/hu553in/garrote/actions/workflows/ci.yml)
[![Listed in Awesome Blood](https://img.shields.io/badge/Listed%20in-Awesome%20Blood-c81e32?style=flat-square)](https://techdev009.github.io/awesome-blood/)
[![Listed on blood.so](https://blood.so/badges/hu553in--garrote.svg)](https://blood.so/project/hu553in--garrote/)
[![Garrote project score on HOL](https://img.shields.io/endpoint?url=https%3A%2F%2Fhol.org%2Fapi%2Fregistry%2Fbadges%2Fblood%2Fawesome-garrote)](https://hol.org/registry/blood-lang/awesome-garrote)

A native process and port killer for macOS and Linux, written in [Blood](https://blood-lang.org).
Target a TCP or UDP port, PID, process name, command line, or regex.

![Garrote lists TCP listeners, frees port 3000, then stops the API on port 8080 and its worker.](assets/demo.gif)

- **Free a port.** Use `garrote :3000` for TCP listeners or `garrote udp:9000` for local UDP
  sockets. Garrote reads `sysctl` and `libproc` on macOS and `/proc` on Linux.
- **Give processes time to exit.** By default, `--bleed` sends `SIGINT` and waits up to 1.5s, then
  sends `SIGTERM` and waits up to 2.5s. It sends `SIGKILL` only if the process is still running and
  waits up to 1s for exit. If the process ignores `SIGINT`, Garrote starts with `SIGTERM`.
- **Protect the calling shell.** Even with `--force`, Garrote blocks itself and its ancestors. It
  checks each process's start time before sending a signal in case the OS reused the PID. On Linux
  kernels with pidfd support, the signal can reach only the process it checked.

```bash
$ garrote :3000
killed pid 4182 (node) via SIGINT in 12ms [tcp:3000]

$ garrote --dry-run --json :3000 :8080
{"version":1,"command":"kill","status":"dry_run","dry_run":true,"results":[{"pid":4182,"ppid":4100,"name":"node","cmdline":"node server.js","ports":["tcp:3000"],"outcome":"would_kill","final_signal":null,"stages":[],"elapsed_ms":0,"error":null}],"skipped":[],"unmatched":[":8080"],"hidden_ports":[],"inaccessible_count":14}
```

## Install

Garrote is pre-alpha. Expect bugs. Prebuilt binaries support macOS 15+ on Apple silicon and Linux on
x86-64 and arm64. Linux binaries link musl statically and run on Alpine without glibc.

### Homebrew

```bash
brew install hu553in/tap/garrote
```

### Shell installer

```bash
sh -c 'script=$(curl -fsSL https://garrote.hu553in.dev/install.sh) && sh -c "$script"'
```

The script checks the archive SHA-256 checksum and runs `garrote --version` before replacing
`~/.local/bin/garrote`. Set `GARROTE_INSTALL_DIR` to change the path, or set
`GARROTE_VERSION=vX.Y.Z` to pin a release. If `sudo` cannot find Garrote, use the full path to the
installed binary.

### Build from source

Install Make, Clang, and the [Blood](https://blood-lang.org) version pinned in
[package.blood](package.blood). On Linux, use Clang 18 or newer on arm64 (16 or newer on x86-64) and
install `lld` for link-time optimization. On macOS, use Apple Clang 17 or newer.

```bash
git clone https://github.com/hu553in/garrote
cd garrote
blood pkg fetch
make build-blood
./garrote --version
```

Use `./garrote` in this directory or copy the binary to a directory on your `PATH` to run `garrote`
from anywhere.

To build the static Linux release binary, install `musl-dev` and `gcc` on Ubuntu and run
`make build-blood MUSL=1`.

### Shell completions

Homebrew installs completions for Bash, Zsh, and Fish. If you installed Garrote another way,
generate the script for your shell.

```sh
# Bash
garrote --completions bash > ~/.garrote.bash

# Zsh
mkdir -p ~/.zfunc
garrote --completions zsh > ~/.zfunc/_garrote

# Fish
mkdir -p ~/.config/fish/completions
garrote --completions fish > ~/.config/fish/completions/garrote.fish
```

For Bash, add `source ~/.garrote.bash` to `~/.bashrc` or your login profile (usually
`~/.bash_profile`). For Zsh, put `fpath=(~/.zfunc $fpath)` in `~/.zshrc` before `compinit` runs. If
your setup doesn't run `compinit`, add `autoload -Uz compinit && compinit` after the `fpath` line.
Fish loads the script automatically. Restart your shell.

## Usage

```bash
garrote :3000                          # free TCP port 3000 with --bleed escalation
garrote list udp:9000                  # find processes using local UDP port 9000
garrote --include-connected :3000      # also match local TCP ESTABLISHED and CLOSE_WAIT on port 3000
garrote node                           # kill 1 match, or prompt on >1 (exit 4 in non-TTY without --yes)
garrote --tree :3000                   # stop the listeners and their descendants
garrote list --ports                   # list processes listening on TCP ports
garrote list --ancestors :3000         # show the processes that launched the listener
garrote --dry-run --json :3000 :8080   # structured v1 JSON plan for scripts and coding agents
garrote -s HUP pid:12345               # send SIGHUP to a PID (e.g. nginx master) and exit without waiting
garrote -s CONT :3000                  # resume a stopped process listening on port 3000
```

### Target syntax

| Input                                          | Meaning                                                         |
| ---------------------------------------------- | --------------------------------------------------------------- |
| `:3000`, `port:3000`, `tcp:3000`               | Processes listening on TCP port `3000`                          |
| `udp:9000`                                     | Processes with a bound or connected socket on UDP port `9000`   |
| `12345`, `pid:12345`                           | Exact PID from `2` to `2147483647`                              |
| `node`, `name:node`                            | Case-insensitive substring on process name                      |
| `cmd:vite`, or bare text with `-f` or `--full` | Case-insensitive substring on full command line                 |
| `/^node.*api$/`, `re:^node.*api$`              | Regular expression on full command line                         |
| `garrote -- list`, `garrote -9 -- list`        | Target `list` (name substring) instead of the `list` subcommand |

Port targets match the local end of a socket. Use `--include-connected` with an explicit TCP target
to match `ESTABLISHED` and `CLOSE_WAIT` sockets too. This works for both listing and stopping
processes. On its own, `garrote list --ports` shows TCP listeners.

If a server keeps restarting, use `garrote list --ancestors :3000` to look for a watcher. The `ROLE`
column distinguishes direct matches (`match`) from their visible ancestors (`parent`). Shared
parents appear once. This list option requires a target or `--ports` and conflicts with `--tree` and
`--json`. With `--ports`, parents can appear even if they own no ports.

On macOS, a port can still be in use when Garrote cannot inspect its owner. On Linux, port lookups
stay in Garrote's network namespace. If Docker maps host port `8080` to container port `3000`, run
`garrote list :3000` inside the container to find the server.

### Exit codes

| Code  | Meaning                                                                                                    |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| `0`   | Success, a clean dry run, or a canceled prompt. If some targets matched, missing ones produce a warning.   |
| `1`   | No target matched.                                                                                         |
| `2`   | Invalid arguments or conflicting flags.                                                                    |
| `3`   | A target failed, all matches were skipped, or a targeted Linux port had a hidden PID. Includes I/O errors. |
| `4`   | Confirmation required without a TTY or in JSON mode. No signals sent.                                      |
| `130` | Interrupted by `Ctrl-C`.                                                                                   |

Garrote asks which processes to stop when a name, command line, or regex matches several eligible
processes. With `udp:<port>` or `--include-connected`, it asks whenever the command matches more
than one eligible process directly. Each process counts once, before `--tree` adds descendants.
Plain TCP targets can still stop multiple listeners without prompting.

Use `--dry-run` to preview matches or `--yes` to confirm all. With `--tree`, choosing all includes
new descendants. Choosing numbers limits the operation to the selected rows.

After confirmation, Garrote rechecks port ownership using the same protocol and socket states. If a
running process no longer matches any of its selected ports, Garrote skips it and exits `3` unless
another target or a confirmed tree also selects it. If the process has already exited, Garrote exits
`0` unless another error occurred. A new port owner doesn't inherit the selection.

If the chain of parent processes is incomplete, Garrote blocks targets it cannot rule out as
ancestors. On Linux, processes started after the oldest visible parent in the chain remain eligible.
`garrote list --ports` can succeed with incomplete results. Check `hidden_ports` and
`inaccessible_count` in JSON mode.

See the [CLI and JSON v1 reference](https://garrote.hu553in.dev/index.md) for all flags, exit
conditions, and examples. The site also serves that reference with `Accept: text/markdown` and lists
its resources in [llms.txt](https://garrote.hu553in.dev/llms.txt).

## Benchmarks

[See measurements](https://garrote.hu553in.dev/#bench) for port discovery with `garrote list` and
`lsof`, startup time, and binary size. These are local builds. [Results](bench/results.json) include
the machine, tool versions, run counts, and timing statistics. To measure your own build, run
`make bench` with `hyperfine` and `lsof` installed.

On Linux, run `bun bench/ports.ts ./before ./after` to compare two Garrote builds on one TCP
listener. It checks the owner and alternates the builds for 16 pairs per workload. It runs first
under normal load, then with 64 extra sleeping processes, then with 128 unrelated TCP connections
after the sleepers exit. JSON on stdout includes the binary hashes, host details, paired timings,
medians, and ranges. This command leaves the published results unchanged.

## Why Blood?

Blood's `service Platform` lets the tests supply a clock, process table, and terminal. They can
simulate a PID changing hands between signals or a worker spawning during shutdown without starting
real processes.

On Linux, Garrote reads `/proc` in Blood. On macOS, [a C shim](c/macos_proc.c) provides `sysctl`,
`libproc` socket inspection, and `ttyname_r`.

## Development

See [Contributing](CONTRIBUTING.md) for pull requests. Report vulnerabilities
[privately](SECURITY.md).

Run `blood toolchain install <version>` with the [Blood](https://blood-lang.org) version pinned in
[package.blood](package.blood). `make check` compares [NOTICE](NOTICE) with the license files in
that installation.

Use Bun and Node.js matching `packageManager` and `engines.node` in
[site/package.json](site/package.json).

On Linux, install Make, Clang (18 or newer on arm64, 16 or newer on x86-64), LLD, `ps` (procps or
procps-ng), and the tools listed in the Homebrew command. ASan and UBSan tests require the matching
compiler-rt package (`libclang-rt-dev` on Ubuntu). On macOS, install the Command Line Tools (Apple
Clang 17 or newer) and run:

```bash
brew install clang-format cppcheck shfmt shellcheck lefthook actionlint cocogitto
```

On either platform:

```bash
make install-deps
lefthook install
make check
```

- Run `make check-fix` to apply formatting and lint fixes before the full check.
- Run `make check-static` or `make check-static-fix` for static checks without tests, site builds,
  or vulnerability audits.
- Run `bun --cwd site dev` to preview the site locally on port `4321`.
- With Docker, VHS, and FFmpeg installed, run `make demo` to regenerate
  [the terminal GIF](assets/demo.gif). It starts the Docker containers required by
  [the VHS tape](assets/demo.tape). Use a Linux x86-64 build at `./garrote` on Linux or
  `dist/garrote-linux-x64` on macOS, or set `GARROTE_BIN` to its absolute path.

### Releases

Configure Git to sign commits with a key GitHub recognizes. You need permission to push to `main`
and create `v*` tags.

Start from a clean `main` checkout tracking `origin/main`. Release It! calculates the next version
from Git tags.

Install `hyperfine` and `lsof`. Use an idle machine for consistent timings. Each release runs
`make bench` after the version bump and includes the results in the release commit.

```bash
make release-patch
# or make release-minor / make release-major
```

`release-it` bumps the version across `package.blood`, `src/model.blood`, `site/package.json`, and
`site/src/data/meta.json`, commits `chore(release): vX.Y.Z`, and pushes the annotated tag. Pushing a
`v*.*.*` tag triggers [CI](.github/workflows/ci.yml) to build and test macOS arm64, Linux x86-64,
and Linux arm64 binaries, then publish a GitHub Release with Conventional Commits notes and
`SHA256SUMS.txt`. For the latest release, CI also opens a formula bump PR in
[`hu553in/homebrew-tap`](https://github.com/hu553in/homebrew-tap), which requires a
`HOMEBREW_TAP_TOKEN` secret with **Contents** and **Pull requests** write access on that repo.

## Deployment

Configure Cloudflare Workers Builds for the `garrote-site` Worker on the GitHub `main` branch.

- Root directory `site`.
- Watch paths `site/*`, `bench/results.json`, `install.sh`, `package.blood`, and `src/model.blood`.
- Build command `bun run build`. This runs `bun sync` before `cf build`.
- Deploy command `bun cf deploy --prebuilt`.

For a manual deployment from an authenticated checkout, run `bun ci` and then `bun run deploy`
inside `site/`.

## License

Garrote uses the [MIT license](LICENSE). See [NOTICE](NOTICE) for third-party licenses.

Homebrew keeps the archive's license files in `$(brew --prefix garrote)`. The shell installer
combines them in `garrote.LICENSE` next to the executable.
