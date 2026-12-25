# Garrote

A fast, zero-footgun process and port killer with graceful `--bleed` signal escalation, written in [Blood](https://blood-lang.org). Free ports, stop stuck dev servers, and inspect sockets from one native binary without `lsof`, `ps`, or Node.js.

- **3.5×–4.0× faster than `lsof`.** Discovers a listening TCP port in **18.2 ms** vs `lsof -i` at **73.1 ms**, and kills it in **20.9 ms** vs `lsof -nP -ti | xargs kill` at **73.0 ms** (measured on Apple M4 Pro, `hyperfine --warmup 5 --runs 50`, [bench/results.json](bench/results.json)).
- **Tiny native binary.** **0.98 MiB** (`1,031,412` bytes), **6.14 ms** cold start, zero external runtime dependencies. Direct `libproc` on macOS and `/proc` on Linux.
- **Graceful `--bleed` by default.** Escalates `SIGINT` (1.5 s, auto-skipped on Linux when `SigIgn` bit 1 is set) → `SIGTERM` (2.5 s) → `SIGKILL` (1 s confirmation), stopping as soon as the process exits.
- **Safe for humans and AI coding agents.** Hard-blocks `pid <= 1`, self, and your entire ancestor chain even under `--force`; verifies `start_token` before every `kill(2)` against PID reuse; emits a stable `--json` v1 contract and exits `4` on non-TTY ambiguity instead of guessing.

```sh
$ garrote :3000
resolved :3000 -> pid 4182 (node, tcp:3000)
pid 4182  killed via SIGTERM (stages: SIGINT, SIGTERM; 1540ms)

$ garrote --dry-run --json :3000 :8080
{"version":1,"command":"kill","status":"dry_run","dry_run":true,"results":[{"pid":4182,"ppid":4100,"name":"node","cmdline":"node server.js","ports":["tcp:3000"],"outcome":"would_kill","final_signal":null,"stages":[],"elapsed_ms":0,"error":null}],"skipped":[],"unmatched":[":8080"],"hidden_ports":[],"inaccessible_count":14}
```

---

## Install

### Homebrew (macOS arm64 & Linux x86-64)

```sh
brew install hu553in/tap/garrote
```

### Shell installer (SHA-256 verified)

```sh
curl -fsSL https://garrote.hu553in.dev/install.sh | sh
```

Installs to `~/.local/bin/garrote` (override with `GARROTE_INSTALL_DIR` or pin a release with `GARROTE_VERSION=v0.1.0`).

### Build from source (requires [Blood `v0.0.22`](https://github.com/anomalyco/blood))

```sh
git clone https://github.com/hu553in/garrote
cd garrote
BLOOD_CPU=generic blood build garrote.main --release -o garrote
```

---

## Usage

```sh
garrote :3000                          # free TCP port 3000 with --bleed escalation
garrote node                           # interactive picker in TTY; exits 4 in non-TTY without --yes
garrote --tree --yes node              # stop supervisor + respawned workers (parent-first SIGKILL)
garrote list --ports                   # list listening sockets without lsof
garrote --dry-run --json :3000 :8080   # structured v1 JSON plan for scripts and AI agents
garrote -s HUP nginx                   # fire-and-forget reload signal without waiting
```

### Target syntax

| Input | Meaning |
| --- | --- |
| `:3000`, `port:3000`, `tcp:3000` | Processes listening on TCP port `3000` |
| `12345`, `pid:12345` | Exact PID (`2..=2147483647`) |
| `node`, `name:node` | Case-insensitive substring on process name |
| `cmd:vite` (or `-f` / `--full`) | Case-insensitive substring on full command line |
| `/^node.*api$/`, `re:^node.*api$` | Regular expression on full command line |
| `garrote -- list` | Literal process named `list` |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success, `--dry-run` ok, TTY prompt canceled (`n`/`Ctrl-D`), `list` without targets, or partial multi-target match (warning on stderr) |
| `1` | No matching targets found |
| `2` | Invalid CLI syntax, conflicting flags, invalid PID/port/regex/signal, or `--timeout < 100ms` |
| `3` | `EPERM`, hidden Linux root port (`sudo` needed), all targets blocked by guardrails, zombie process, or survived `SIGKILL` |
| `4` | Confirmation required in non-TTY mode or `--json` (ambiguous multiple matches without `--yes`) |
| `130` | Interrupted by `Ctrl-C` (`SIGINT`) |

Full CLI & JSON v1 reference for coding agents: [garrote.hu553in.dev/llms.txt](https://garrote.hu553in.dev/llms.txt) or `curl -H "Accept: text/markdown" https://garrote.hu553in.dev/`.

---

## Benchmarks

Measured on Apple M4 Pro (macOS 27.3.1, `blood 0.0.22`, `hyperfine 2.0.0`, `--warmup 5 --runs 50`, [bench/run.sh](bench/run.sh)):

| Suite | `garrote` | Baseline | Speedup |
| --- | --- | --- | --- |
| Port discovery (`garrote list :<port>`) | **18.2 ms** (± 3.1 ms) | 66.3 ms (`lsof -nP -i`) / 73.1 ms (`lsof -i`) | **3.6× / 4.0× faster** |
| Port kill (`garrote -s TERM :<port>`) | **20.9 ms** (± 5.4 ms) | 73.0 ms (`lsof -nP -ti \| xargs kill`) | **3.5× faster** |
| Cold start (`garrote --version`) | **6.14 ms** (± 0.74 ms) | — | — |
| Release binary size (`BLOOD_CPU=generic`) | **0.98 MiB** (`1,031,412` B) | — | — |

---

## Why Blood?

`garrote` is built on pre-alpha Blood `v0.0.22` to stress-test the language on a real systems CLI:

- **`service Platform` (`needs` / `provide`):** OS syscalls, virtual sleep, and monotonic clocks live behind one Blood service. All 24 unit, property (`pkg/verify`), and engine tests run deterministically in milliseconds on `Platform.Fake` + `Stdio.Capture` without spawning processes.
- **Minimal, leak-free FFI:** `ffi.symbols` exports only `["kill", "garrote_*"]` — a 55-line portable `c/posix_signal.c` for `sigaction`/`nanosleep`/`CLOCK_MONOTONIC` and a bounds-checked `c/macos_proc.c` for Apple `libproc` and `KERN_PROCARGS2` (strictly stopping at `argc` so `envp` secrets never leak). Linux parses `/proc` directly in Blood using `std.sys.Fs`.

---

## Development

```sh
blood check
blood test
BLOOD_CPU=generic blood build garrote.main --release -o ./garrote
./tests/e2e.sh ./garrote
./bench/run.sh ./garrote
```

Website (`site/`, TanStack Start on Cloudflare Workers):

```sh
cd site
npm ci
npm run dev
```

## License

MIT — see [LICENSE](LICENSE).
