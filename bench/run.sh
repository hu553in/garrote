#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GARROTE="${1:-$ROOT_DIR/garrote}"
BLOOD_BIN="${BLOOD_BIN:-$(command -v blood || echo "$HOME/.blood/bin/blood")}"

if ! command -v hyperfine >/dev/null 2>&1; then
  echo "error: hyperfine is required to run benchmarks" >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "error: python3 is required to run benchmarks" >&2
  exit 1
fi

BUILT_BY_BENCH=0
if [ ! -x "$GARROTE" ]; then
  echo "Building release binary with BLOOD_CPU=generic..."
  (cd "$ROOT_DIR" && BLOOD_CPU=generic "$BLOOD_BIN" build garrote.main --release -o "$GARROTE")
  BUILT_BY_BENCH=1
fi
GARROTE="$(cd "$(dirname "$GARROTE")" && pwd)/$(basename "$GARROTE")"

TMPDIR_BENCH="$(mktemp -d "${TMPDIR:-/tmp}/garrote-bench.XXXXXX")"
BENCH_TOKEN="garrote_bench_fixture_$$"
DISC_PID=""

kill_fixture_if_ours() {
  python3 - "$1" "$2" <<'PY'
import os, signal, subprocess, sys
pid = int(sys.argv[1])
token = sys.argv[2]
try:
    cmd = subprocess.check_output(["ps", "-ww", "-p", str(pid), "-o", "command="], stderr=subprocess.DEVNULL, text=True)
except Exception:
    sys.exit(0)
if token in cmd:
    try:
        os.kill(pid, signal.SIGKILL)
    except Exception:
        pass
PY
}

cleanup() {
  if [ -n "$DISC_PID" ]; then
    kill_fixture_if_ours "$DISC_PID" "$BENCH_TOKEN" || true
  fi
  if [ -f "$TMPDIR_BENCH/kill.pid" ]; then
    OLD_PID="$(cat "$TMPDIR_BENCH/kill.pid" 2>/dev/null || true)"
    if [ -n "$OLD_PID" ]; then
      kill_fixture_if_ours "$OLD_PID" "$BENCH_TOKEN" || true
    fi
  fi
  rm -rf "$TMPDIR_BENCH"
}
trap cleanup EXIT

WARMUP="${GARROTE_BENCH_WARMUP:-5}"
RUNS="${GARROTE_BENCH_RUNS:-50}"
OUT_JSON="${GARROTE_BENCH_OUT:-$ROOT_DIR/bench/results.json}"

# Find two free ephemeral ports unoccupied on all IPv4/IPv6 addresses and protocols (TCP + UDP)
PORTS_OUT="$(python3 -c '
import socket, subprocess

def find_free_port(exclude=()):
    for _ in range(64):
        s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s4.bind(("0.0.0.0", 0))
            p = s4.getsockname()[1]
        finally:
            s4.close()
        if p in exclude:
            continue
        try:
            s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
            s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
            s6.bind(("::", p))
            s6.close()
        except OSError:
            continue
        out = subprocess.run(
            ["lsof", "-nP", "-ti", f":{p}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        ).stdout.strip()
        if not out:
            return p
    raise RuntimeError("failed to find exclusively free dual-stack ephemeral port")

p1 = find_free_port()
p2 = find_free_port(exclude=(p1,))
print(p1, p2)
')"
DISC_PORT="$(printf "%s" "$PORTS_OUT" | awk '{print $1}')"
KILL_PORT="$(printf "%s" "$PORTS_OUT" | awk '{print $2}')"

# 1. Start persistent TCP LISTEN server for PORT DISCOVERY benchmark
python3 -c '
import socket, sys, time
port = int(sys.argv[1])
ready = sys.argv[2]
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", port))
s.listen(5)
open(ready, "w").write("ok")
time.sleep(300)
' "$DISC_PORT" "$TMPDIR_BENCH/disc.ready" "$BENCH_TOKEN" &
DISC_PID=$!

for _ in $(seq 1 100); do
  [ -s "$TMPDIR_BENCH/disc.ready" ] && break
  sleep 0.02
done

GARROTE_QUOTED="$(python3 -c 'import shlex, sys; print(shlex.quote(sys.argv[1]))' "$GARROTE")"

echo "==> 1/4 PORT DISCOVERY (TCP LISTEN :$DISC_PORT)"
hyperfine \
  --shell=none \
  --warmup "$WARMUP" \
  --runs "$RUNS" \
  --export-json "$TMPDIR_BENCH/discovery.json" \
  -n "garrote list :<port>" "$GARROTE_QUOTED list :$DISC_PORT" \
  -n "lsof -nP -i TCP:<port> -sTCP:LISTEN" "lsof -nP -i TCP:$DISC_PORT -sTCP:LISTEN" \
  -n "lsof -i TCP:<port> -sTCP:LISTEN" "lsof -i TCP:$DISC_PORT -sTCP:LISTEN"

kill_fixture_if_ours "$DISC_PID" "$BENCH_TOKEN" || true
wait "$DISC_PID" 2>/dev/null || true
DISC_PID=""

# 2. PORT KILL benchmark (fire-and-forget dispatch latency; exit + rebind verified per sample via --conclude)
cat > "$TMPDIR_BENCH/prep_server.py" <<'PY'
import json, os, signal, socket, subprocess, sys, time

port = int(sys.argv[1])
pid_file = sys.argv[2]
ready_file = sys.argv[3]
token = sys.argv[4]
garrote_bin = sys.argv[5]

def is_our_fixture(pid, tok):
    try:
        out = subprocess.check_output(
            ["ps", "-ww", "-p", str(pid), "-o", "command="],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return tok in out
    except Exception:
        return False

if os.path.exists(pid_file):
    try:
        old = int(open(pid_file).read().strip())
        if is_our_fixture(old, token):
            os.kill(old, signal.SIGKILL)
    except Exception:
        pass
    try:
        os.remove(pid_file)
    except OSError:
        pass
if os.path.exists(ready_file):
    os.remove(ready_file)

for _ in range(100):
    s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        s4.bind(("0.0.0.0", port))
        s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        s6.bind(("::", port))
        s4.close()
        s6.close()
        break
    except OSError:
        s4.close()
        s6.close()
        time.sleep(0.01)

code = """
import re, socket, subprocess, sys, time
port = int(sys.argv[1])
ready = sys.argv[2]
socks = []
v4_addrs = {"127.0.0.1"}
v6_addrs = {"::1"}
if sys.platform == "darwin":
    out = subprocess.check_output(["ifconfig"], text=True)
    for line in out.splitlines():
        m4 = re.match(r"\\s+inet (\\d+\\.\\d+\\.\\d+\\.\\d+)\\b", line)
        if m4:
            v4_addrs.add(m4.group(1))
        m6 = re.match(r"\\s+inet6 ([0-9a-fA-F:]+)(?:%[^\\s]+)?\\b", line)
        if m6 and not m6.group(1).lower().startswith("fe80:"):
            v6_addrs.add(m6.group(1))

# Require full dual-stack reservation (wildcards + on macOS every local unicast IP, no SO_REUSEPORT)
s4w = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
if sys.platform == "darwin":
    s4w.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s4w.bind(("0.0.0.0", port))
s4w.listen(5)
socks.append(s4w)

s6w = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
s6w.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
if sys.platform == "darwin":
    s6w.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s6w.bind(("::", port))
s6w.listen(5)
socks.append(s6w)

if sys.platform == "darwin":
    for ip in sorted(v4_addrs):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind((ip, port))
        s.listen(5)
        socks.append(s)
    for ip in sorted(v6_addrs):
        s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
        s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind((ip, port))
        s.listen(5)
        socks.append(s)

open(ready, "w").write("ok")
time.sleep(60)
"""
p = subprocess.Popen(
    [sys.executable, "-c", code, str(port), ready_file, token],
    stdin=subprocess.DEVNULL,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    close_fds=True,
    start_new_session=True,
)
open(pid_file, "w").write(f"{p.pid}\n")

ready_ok = False
for _ in range(200):
    if p.poll() is not None:
        break
    if os.path.exists(ready_file) and os.path.getsize(ready_file) > 0:
        ready_ok = True
        break
    time.sleep(0.01)
if not ready_ok:
    if is_our_fixture(p.pid, token):
        os.kill(p.pid, signal.SIGKILL)
    sys.stderr.write(f"error: fixture failed mandatory dual-stack reservation on port :{port}\n")
    sys.exit(1)

# Refuse the sample if ANY unrelated TCP or UDP socket shares :port across any address family
lsof_out = subprocess.run(
    ["lsof", "-nP", "-ti", f":{port}"],
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True,
).stdout.split()
lsof_pids = sorted({int(x) for x in lsof_out if x.isdigit()})
g_res = subprocess.run(
    [garrote_bin, "list", "--ports", "--json", f":{port}"],
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True,
)
g_ok = False
g_pids = []
g_hidden = []
if g_res.returncode == 0:
    try:
        g_data = json.loads(g_res.stdout)
        g_pids = sorted({int(pr["pid"]) for pr in g_data.get("processes", [])})
        g_hidden = g_data.get("hidden_ports", [])
        g_ok = True
    except Exception:
        g_ok = False

if lsof_pids != [p.pid] or not g_ok or g_pids != [p.pid] or g_hidden:
    if is_our_fixture(p.pid, token):
        try:
            os.kill(p.pid, signal.SIGKILL)
        except OSError:
            pass
    sys.stderr.write(
        f"error: refusing sample on :{port}; expected sole fixture [{p.pid}], "
        f"lsof_all={lsof_pids}, garrote={g_pids}, hidden={g_hidden}\n"
    )
    sys.exit(1)
PY

cat > "$TMPDIR_BENCH/conclude_server.py" <<'PY'
import os, signal, socket, subprocess, sys, time

port = int(sys.argv[1])
pid_file = sys.argv[2]
ready_file = sys.argv[3]
token = sys.argv[4]

def is_our_fixture(pid, tok):
    try:
        out = subprocess.check_output(
            ["ps", "-ww", "-p", str(pid), "-o", "command="],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return tok in out
    except Exception:
        return False

if not os.path.exists(pid_file):
    sys.stderr.write("error: missing fixture pid file during conclude verification\n")
    sys.exit(1)

pid = int(open(pid_file).read().strip())
exited = False
deadline = time.monotonic() + 2.0
while time.monotonic() < deadline:
    if not is_our_fixture(pid, token):
        exited = True
        break
    time.sleep(0.005)

if not exited:
    if is_our_fixture(pid, token):
        try:
            os.kill(pid, signal.SIGKILL)
        except Exception:
            pass
    sys.stderr.write(f"error: fixture pid {pid} did not exit after kill command\n")
    sys.exit(1)

rebound = False
deadline = time.monotonic() + 1.0
while time.monotonic() < deadline:
    s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        s4.bind(("0.0.0.0", port))
        s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        s6.bind(("::", port))
        s4.close()
        s6.close()
        rebound = True
        break
    except OSError:
        s4.close()
        s6.close()
        time.sleep(0.005)

for path in (pid_file, ready_file):
    try:
        os.remove(path)
    except OSError:
        pass

if not rebound:
    sys.stderr.write(f"error: port :{port} was not re-bindable after kill command\n")
    sys.exit(1)
PY

cat > "$TMPDIR_BENCH/clean_server.py" <<'PY'
import os, signal, subprocess, sys

pid_file = sys.argv[1]
token = sys.argv[2]

if os.path.exists(pid_file):
    try:
        pid = int(open(pid_file).read().strip())
        out = subprocess.check_output(
            ["ps", "-ww", "-p", str(pid), "-o", "command="],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        if token in out:
            os.kill(pid, signal.SIGKILL)
    except Exception:
        pass
    try:
        os.remove(pid_file)
    except OSError:
        pass
PY

export GARROTE_BENCH_BIN="$GARROTE"
export GARROTE_BENCH_PREP="$TMPDIR_BENCH/prep_server.py"
export GARROTE_BENCH_CONCLUDE="$TMPDIR_BENCH/conclude_server.py"
export GARROTE_BENCH_CLEAN="$TMPDIR_BENCH/clean_server.py"
export GARROTE_BENCH_PIDFILE="$TMPDIR_BENCH/kill.pid"
export GARROTE_BENCH_READYFILE="$TMPDIR_BENCH/kill.ready"
export GARROTE_BENCH_TOKEN="$BENCH_TOKEN"
export GARROTE_BENCH_KILL_PORT="$KILL_PORT"

# shellcheck disable=SC2016
PREP_CMD='python3 "$GARROTE_BENCH_PREP" "$GARROTE_BENCH_KILL_PORT" "$GARROTE_BENCH_PIDFILE" "$GARROTE_BENCH_READYFILE" "$GARROTE_BENCH_TOKEN" "$GARROTE_BENCH_BIN"'
# shellcheck disable=SC2016
CONCLUDE_CMD='python3 "$GARROTE_BENCH_CONCLUDE" "$GARROTE_BENCH_KILL_PORT" "$GARROTE_BENCH_PIDFILE" "$GARROTE_BENCH_READYFILE" "$GARROTE_BENCH_TOKEN"'
# shellcheck disable=SC2016
CLEAN_CMD='python3 "$GARROTE_BENCH_CLEAN" "$GARROTE_BENCH_PIDFILE" "$GARROTE_BENCH_TOKEN"'

# shellcheck disable=SC2016
KILL_ARGS=(
  --shell=default
  --warmup "$WARMUP"
  --runs "$RUNS"
  --prepare "$PREP_CMD"
  --conclude "$CONCLUDE_CMD"
  --cleanup "$CLEAN_CMD"
  --export-json "$TMPDIR_BENCH/kill.json"
  -n "garrote -s TERM :<port>" '"$GARROTE_BENCH_BIN" -s TERM ":$GARROTE_BENCH_KILL_PORT"'
  -n "lsof -nP -ti TCP:<port> -sTCP:LISTEN -> kill (verified)" 'read -r want < "$GARROTE_BENCH_PIDFILE" && got="$(lsof -nP -ti "TCP:$GARROTE_BENCH_KILL_PORT" -sTCP:LISTEN)" && [ "$got" = "$want" ] && kill "$got"'
  -n "lsof -ti TCP:<port> -sTCP:LISTEN -> kill (verified)" 'read -r want < "$GARROTE_BENCH_PIDFILE" && got="$(lsof -ti "TCP:$GARROTE_BENCH_KILL_PORT" -sTCP:LISTEN)" && [ "$got" = "$want" ] && kill "$got"'
)

echo "==> 2/4 PORT KILL (TCP LISTEN :$KILL_PORT; fire-and-forget dispatch, verified exited & re-bindable per run)"
hyperfine "${KILL_ARGS[@]}"

# 3. COLD START benchmark
COLD_ARGS=(
  --shell=none
  --warmup "$WARMUP"
  --runs "$RUNS"
  --export-json "$TMPDIR_BENCH/cold.json"
  -n "garrote --version" "$GARROTE_QUOTED --version"
)
if command -v killport >/dev/null 2>&1; then
  COLD_ARGS+=(-n "killport --version" "killport --version")
fi
if command -v fkill >/dev/null 2>&1; then
  COLD_ARGS+=(-n "fkill --version" "fkill --version")
fi

echo "==> 3/4 COLD START"
hyperfine "${COLD_ARGS[@]}"

# 4. Assemble results.json
echo "==> 4/4 BINARY SIZE & writing $OUT_JSON"
mkdir -p "$(dirname "$OUT_JSON")"

python3 - "$OUT_JSON" "$GARROTE" "$BLOOD_BIN" "$TMPDIR_BENCH" "$WARMUP" "$RUNS" "$BUILT_BY_BENCH" <<'PY'
import datetime
import json
import os
import platform
import subprocess
import sys

out_path, garrote_bin, blood_bin, tmpdir, warmup, runs, built_flag = sys.argv[1:8]
built_by_bench = built_flag == "1"

def cmd_out(cmd):
    try:
        return subprocess.check_output(cmd, stderr=subprocess.DEVNULL, text=True).strip()
    except Exception:
        return "unknown"

if sys.platform == "darwin":
    cpu = cmd_out(["sysctl", "-n", "machdep.cpu.brand_string"])
    os_ver = f"macOS {cmd_out(['sw_vers', '-productVersion'])}"
else:
    cpu = "unknown"
    try:
        for line in open("/proc/cpuinfo"):
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except Exception:
        pass
    os_ver = f"{platform.system()} {platform.release()}"

def sanitize_cmd(cmd_str):
    return cmd_str.replace(garrote_bin, "./garrote")

def load_hf(name):
    data = json.load(open(os.path.join(tmpdir, name)))
    rows = []
    for r in data["results"]:
        if "summary" in r and "time_wall_clock" in r["summary"]:
            tw = r["summary"]["time_wall_clock"]
            meas = r.get("measurements", [])
            bad = [m["exit_code"] for m in meas if m.get("exit_code", 0) != 0]
            if bad:
                raise RuntimeError(f"benchmark {r['command']!r} had non-zero exit codes: {bad[:5]}")
            rows.append({
                "name": r.get("name") or r["command"],
                "command": sanitize_cmd(r["command"]),
                "mean_ms": round(tw["mean"] * 1000.0, 3),
                "median_ms": round(tw["median"] * 1000.0, 3),
                "min_ms": round(tw["min"] * 1000.0, 3),
                "max_ms": round(tw["max"] * 1000.0, 3),
                "stddev_ms": round((tw.get("stddev") or 0.0) * 1000.0, 3),
                "runs": int(tw.get("count", len(meas))),
            })
        else:
            bad = [c for c in r.get("exit_codes", []) if c != 0]
            if bad:
                raise RuntimeError(f"benchmark {r['command']!r} had non-zero exit codes: {bad[:5]}")
            rows.append({
                "name": r.get("name") or r["command"],
                "command": sanitize_cmd(r["command"]),
                "mean_ms": round(r["mean"] * 1000.0, 3),
                "median_ms": round(r["median"] * 1000.0, 3),
                "min_ms": round(r["min"] * 1000.0, 3),
                "max_ms": round(r["max"] * 1000.0, 3),
                "stddev_ms": round((r.get("stddev") or 0.0) * 1000.0, 3),
                "runs": len(r.get("times", [])),
            })
    return rows

bin_bytes = os.path.getsize(garrote_bin)
size_label = (
    "garrote (--release, BLOOD_CPU=generic)"
    if built_by_bench
    else f"garrote (custom binary: {os.path.basename(garrote_bin)})"
)
size_rows = [
    {
        "name": size_label,
        "bytes": bin_bytes,
        "mb": round(bin_bytes / (1024.0 * 1024.0), 3),
    }
]

payload = {
    "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "environment": {
        "os": os_ver,
        "arch": platform.machine(),
        "cpu": cpu,
        "blood_version": cmd_out([blood_bin, "--version"]),
        "garrote_version": cmd_out([garrote_bin, "--version"]),
        "hyperfine_version": cmd_out(["hyperfine", "--version"]),
        "built_by_bench": built_by_bench,
        "port_kill_metric": "fire-and-forget signal dispatch latency (fixture exit and port re-bind verified per run via --conclude)",
        "warmup": int(warmup),
        "runs": int(runs),
    },
    "benchmarks": {
        "port_discovery": load_hf("discovery.json"),
        "port_kill": load_hf("kill.json"),
        "cold_start": load_hf("cold.json"),
        "binary_size": size_rows,
    },
}

with open(out_path, "w") as f:
    json.dump(payload, f, indent=2)
    f.write("\n")

print(json.dumps(payload, indent=2))
PY

if [ "${GARROTE_BENCH_NO_SYNC:-0}" != "1" ] && [ -d "$ROOT_DIR/site/src/data" ]; then
  cp "$OUT_JSON" "$ROOT_DIR/site/src/data/benchmarks.json"
  echo "Synced $OUT_JSON -> site/src/data/benchmarks.json"
fi
