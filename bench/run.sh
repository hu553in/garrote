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

if [ ! -x "$GARROTE" ]; then
  echo "Building release binary with BLOOD_CPU=generic..."
  (cd "$ROOT_DIR" && BLOOD_CPU=generic "$BLOOD_BIN" build garrote.main --release -o "$GARROTE")
fi

TMPDIR_BENCH="$(mktemp -d "${TMPDIR:-/tmp}/garrote-bench.XXXXXX")"
DISC_PID=""
cleanup() {
  if [ -n "$DISC_PID" ]; then
    kill -9 "$DISC_PID" 2>/dev/null || true
  fi
  if [ -f "$TMPDIR_BENCH/kill.pid" ]; then
    kill -9 "$(cat "$TMPDIR_BENCH/kill.pid")" 2>/dev/null || true
  fi
  rm -rf "$TMPDIR_BENCH"
}
trap cleanup EXIT

WARMUP=5
RUNS=50

# Find two free ephemeral ports
PORTS_OUT="$(python3 -c '
import socket
s1 = socket.socket(); s1.bind(("127.0.0.1", 0)); p1 = s1.getsockname()[1]
s2 = socket.socket(); s2.bind(("127.0.0.1", 0)); p2 = s2.getsockname()[1]
s1.close(); s2.close()
print(p1, p2)
')"
DISC_PORT="$(printf "%s" "$PORTS_OUT" | awk '{print $1}')"
KILL_PORT="$(printf "%s" "$PORTS_OUT" | awk '{print $2}')"

# 1. Start persistent TCP server for PORT DISCOVERY benchmark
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
' "$DISC_PORT" "$TMPDIR_BENCH/disc.ready" &
DISC_PID=$!

for _ in $(seq 1 100); do
  [ -s "$TMPDIR_BENCH/disc.ready" ] && break
  sleep 0.02
done

echo "==> 1/4 PORT DISCOVERY (port :$DISC_PORT)"
hyperfine \
  --shell=none \
  --warmup "$WARMUP" \
  --runs "$RUNS" \
  --export-json "$TMPDIR_BENCH/discovery.json" \
  -n "garrote list :<port>" "$GARROTE list :$DISC_PORT" \
  -n "lsof -nP -i :<port>" "lsof -nP -i :$DISC_PORT" \
  -n "lsof -i :<port>" "lsof -i :$DISC_PORT"

kill -9 "$DISC_PID" 2>/dev/null || true
DISC_PID=""

# 2. PORT KILL benchmark (fire-and-forget symmetric semantics)
cat > "$TMPDIR_BENCH/prep_server.py" <<'PY'
import os, socket, subprocess, sys, time

port = int(sys.argv[1])
pid_file = sys.argv[2]
ready_file = sys.argv[3]

if os.path.exists(pid_file):
    try:
        old = int(open(pid_file).read().strip())
        os.kill(old, 9)
    except Exception:
        pass
if os.path.exists(ready_file):
    os.remove(ready_file)

for _ in range(100):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(("127.0.0.1", port))
        s.close()
        break
    except OSError:
        s.close()
        time.sleep(0.01)

code = f"""
import socket, time
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", {port}))
s.listen(5)
open({ready_file!r}, "w").write("ok")
time.sleep(60)
"""
p = subprocess.Popen(
    [sys.executable, "-c", code],
    stdin=subprocess.DEVNULL,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    close_fds=True,
    start_new_session=True,
)
open(pid_file, "w").write(str(p.pid))

for _ in range(200):
    if os.path.exists(ready_file) and os.path.getsize(ready_file) > 0:
        sys.exit(0)
    time.sleep(0.01)
sys.exit(1)
PY

cat > "$TMPDIR_BENCH/clean_server.py" <<'PY'
import os, signal, sys, time
pid_file = sys.argv[1]
if os.path.exists(pid_file):
    try:
        pid = int(open(pid_file).read().strip())
        for _ in range(50):
            os.kill(pid, 0)
            time.sleep(0.005)
        os.kill(pid, signal.SIGKILL)
    except Exception:
        pass
PY

PREP_CMD="python3 $TMPDIR_BENCH/prep_server.py $KILL_PORT $TMPDIR_BENCH/kill.pid $TMPDIR_BENCH/kill.ready"
CLEAN_CMD="python3 $TMPDIR_BENCH/clean_server.py $TMPDIR_BENCH/kill.pid"

KILL_ARGS=(
  --shell=default
  --warmup "$WARMUP"
  --runs "$RUNS"
  --prepare "$PREP_CMD"
  --cleanup "$CLEAN_CMD"
  --export-json "$TMPDIR_BENCH/kill.json"
  -n "garrote -s TERM :<port>" "$GARROTE -s TERM :$KILL_PORT"
  -n "lsof -nP -ti :<port> | xargs kill" "lsof -nP -ti :$KILL_PORT | xargs kill"
  -n "lsof -ti :<port> | xargs kill" "lsof -ti :$KILL_PORT | xargs kill"
)
if command -v killport >/dev/null 2>&1; then
  KILL_ARGS+=(-n "killport <port>" "killport $KILL_PORT")
fi
if command -v fkill >/dev/null 2>&1; then
  KILL_ARGS+=(-n "fkill :<port>" "fkill :$KILL_PORT")
fi

echo "==> 2/4 PORT KILL (port :$KILL_PORT)"
hyperfine "${KILL_ARGS[@]}"

# 3. COLD START benchmark
COLD_ARGS=(
  --shell=none
  --warmup "$WARMUP"
  --runs "$RUNS"
  --export-json "$TMPDIR_BENCH/cold.json"
  -n "garrote --version" "$GARROTE --version"
)
if command -v killport >/dev/null 2>&1; then
  COLD_ARGS+=(-n "killport --version" "killport --version")
fi
if command -v fkill >/dev/null 2>&1; then
  COLD_ARGS+=(-n "fkill --version" "fkill --version")
fi

echo "==> 3/4 COLD START"
hyperfine "${COLD_ARGS[@]}"

# 4. Assemble bench/results.json
echo "==> 4/4 BINARY SIZE & writing bench/results.json"
mkdir -p "$ROOT_DIR/bench"

python3 - "$ROOT_DIR/bench/results.json" "$GARROTE" "$BLOOD_BIN" "$TMPDIR_BENCH" "$WARMUP" "$RUNS" <<'PY'
import datetime
import json
import os
import platform
import subprocess
import sys

out_path, garrote_bin, blood_bin, tmpdir, warmup, runs = sys.argv[1:7]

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
                "command": r["command"],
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
                "command": r["command"],
                "mean_ms": round(r["mean"] * 1000.0, 3),
                "median_ms": round(r["median"] * 1000.0, 3),
                "min_ms": round(r["min"] * 1000.0, 3),
                "max_ms": round(r["max"] * 1000.0, 3),
                "stddev_ms": round((r.get("stddev") or 0.0) * 1000.0, 3),
                "runs": len(r.get("times", [])),
            })
    return rows

bin_bytes = os.path.getsize(garrote_bin)
size_rows = [
    {
        "name": "garrote (--release, BLOOD_CPU=generic)",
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

if [ -d "$ROOT_DIR/site/src/data" ]; then
  cp "$ROOT_DIR/bench/results.json" "$ROOT_DIR/site/src/data/benchmarks.json"
  echo "Synced bench/results.json -> site/src/data/benchmarks.json"
fi
