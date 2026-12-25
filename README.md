# Garrote

A fast, zero-footgun process and port killer with graceful `--bleed` signal escalation, written in [Blood](https://blood-lang.org). Free ports, stop stuck dev servers, and inspect sockets from one native binary without `lsof`, `ps`, or Node.js.

- **2.7×–3.1× faster than `lsof`.** Discovers a TCP `LISTEN` port in **19.9 ms** vs `lsof -nP -i TCP:<port> -sTCP:LISTEN` at **56.5 ms** (**2.84×**) and `lsof -i` at **61.3 ms** (**3.08×**), and dispatches a fire-and-forget kill (`-s TERM`) in **21.9 ms** vs guarded `lsof -nP -ti ... -> kill` at **59.8 ms** (**2.73×**; measured on Apple M4 Pro, `hyperfine --warmup 5 --runs 50`, [bench/results.json](bench/results.json)).
- **Tiny native binary.** **1.02 MiB** (`1,064,740` bytes), **6.92 ms** cold start, zero external runtime dependencies. Direct `libproc` on macOS and `/proc` on Linux.
- **Graceful `--bleed` by default.** Escalates `SIGINT` (1.5 s, auto-skipped on Linux when `SigIgn` bit 1 is set) → `SIGTERM` (2.5 s) → `SIGKILL` (1 s confirmation), stopping as soon as the process exits.
- **Safe for humans and AI coding agents.** Hard-blocks `pid <= 1`, self, and your entire ancestor chain even under `--force`; verifies `start_token` before every `kill(2)` against PID reuse; emits a stable `--json` v1 contract (including code `2` `invalid_args` errors) and exits `4` on non-TTY ambiguity instead of guessing.

```sh
$ garrote :3000
killed pid 4182 (node) via SIGTERM in 1540ms [tcp:3000]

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
garrote node                           # kills immediately on 1 match; prompts on >1 (exits 4 in non-TTY without --yes)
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
| `2` | Invalid CLI syntax, conflicting flags, invalid PID/port/regex/signal, or `--timeout` outside `100ms..24h` (under `--json`, emits `{"version":1,"command":"error","status":"invalid_args","error":"..."}`) |
| `3` | `EPERM`, hidden Linux root port (`sudo` needed), all targets blocked by guardrails, zombie process, or survived `SIGKILL` |
| `4` | Confirmation required for live runs in non-TTY mode or `--json` (ambiguous multiple matches without `--yes`; `--dry-run` bypasses confirmation) |
| `130` | Interrupted by `Ctrl-C` (`SIGINT`) |

Full CLI & JSON v1 reference for coding agents: [garrote.hu553in.dev/llms.txt](https://garrote.hu553in.dev/llms.txt) or `curl -H "Accept: text/markdown" https://garrote.hu553in.dev/`.

---

## Benchmarks

Measured on Apple M4 Pro (macOS 27.3.1, `blood 0.0.22`, `hyperfine 2.0.0`, `--warmup 5 --runs 50`, [bench/run.sh](bench/run.sh)):

| Suite | `garrote` | Baseline | Speedup |
| --- | --- | --- | --- |
| Port discovery (`garrote list :<port>`) | **19.9 ms** (± 1.1 ms) | 56.5 ms (`lsof -nP -i TCP:<port> -sTCP:LISTEN`) / 61.3 ms (`lsof -i`) | **2.84× / 3.08× faster** |
| Port kill dispatch (`garrote -s TERM :<port>`, exit & re-bind verified per run) | **21.9 ms** (± 5.8 ms) | 59.8 ms (`lsof -nP -ti TCP:<port> -sTCP:LISTEN -> kill (verified)`) / 59.0 ms (`lsof -ti`) | **2.73× / 2.70× faster** |
| Cold start (`garrote --version`) | **6.92 ms** (± 0.90 ms) | — | — |
| Release binary size (`BLOOD_CPU=generic`) | **1.02 MiB** (`1,064,740` B) | — | — |

---

## Why Blood?

`garrote` is built on pre-alpha Blood `v0.0.22` to stress-test the language on a real systems CLI:

- **`service Platform` (`needs` / `provide`):** OS syscalls, virtual sleep, interruptible TTY reads, and monotonic clocks live behind one Blood service. All 39 unit, property (`pkg/verify`), and engine tests run deterministically in milliseconds on `Platform.Fake` + `Stdio.Capture` without spawning processes (backed by 12 live OS E2E tests in `tests/e2e.sh`).
- **Minimal, leak-free FFI:** `ffi.symbols` exports only `["kill", "garrote_*"]` — a 166-line portable `c/posix_signal.c` for `sigaction`/`nanosleep`/`CLOCK_MONOTONIC`/atomic `pselect` on a private `O_NONBLOCK` TTY descriptor and a bounds-checked `c/macos_proc.c` for Apple `libproc` and `KERN_PROCARGS2` (aligned by `PROC_FLAG_LP64`, rejecting front-truncated full-`KERN_ARGMAX` buffers, and strictly bounded to `argc` so `envp` secrets never leak even when `argv[0]` is empty). Linux parses `/proc` directly in Blood using `std.sys.Fs`.

---

## Development

```sh
blood check
blood test
BLOOD_CPU=generic blood build garrote.main --release -o ./garrote
./tests/e2e.sh ./garrote
./bench/run.sh
```

Website (`site/`, TanStack Start on Cloudflare Workers):

```sh
cd site
npm ci
npm test
npm run dev
```

## License

MIT — see [LICENSE](LICENSE).
