#!/usr/bin/env bash
set -euo pipefail

GARROTE="${1:-./garrote}"
if [ ! -x "$GARROTE" ]; then
  echo "error: garrote binary not found or not executable at: $GARROTE" >&2
  exit 1
fi
GARROTE="$(cd "$(dirname "$GARROTE")" && pwd)/$(basename "$GARROTE")"

TMPDIR_E2E="$(mktemp -d "${TMPDIR:-/tmp}/garrote-e2e.XXXXXX")"
PIDS_TO_CLEAN=()

cleanup() {
  for p in "${PIDS_TO_CLEAN[@]:-}"; do
    kill -9 "$p" 2>/dev/null || true
  done
  rm -rf "$TMPDIR_E2E"
}
trap cleanup EXIT

pass() {
  printf "  PASS: %s\n" "$1"
}

echo "Running live E2E tests against $GARROTE"

python3 - "$GARROTE" "$TMPDIR_E2E" <<'PY'
import json
import os
import signal
import socket
import subprocess
import sys
import time

garrote = sys.argv[1]
tmpdir = sys.argv[2]
children = []

def spawn_py(code, extra_args=None):
    cmd = [sys.executable, "-c", code] + (extra_args or [])
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    children.append(p)
    return p

def wait_file(path, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if os.path.exists(path) and os.path.getsize(path) > 0:
            with open(path, "r") as f:
                return f.read().strip()
        time.sleep(0.02)
    raise RuntimeError(f"timed out waiting for {path}")

def run_garrote(*args):
    return subprocess.run(
        [garrote, *args],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

def is_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True

try:
    # 1. Cooperative child exits on SIGINT (stage 1 only)
    ready1 = os.path.join(tmpdir, "coop.ready")
    p1 = spawn_py(f"""
import signal, sys, time
signal.signal(signal.SIGINT, lambda s, f: sys.exit(0))
open({ready1!r}, "w").write("ok")
time.sleep(30)
""")
    wait_file(ready1)
    r1 = run_garrote("--json", str(p1.pid))
    assert r1.returncode == 0, f"coop rc={r1.returncode} stdout={r1.stdout} stderr={r1.stderr}"
    d1 = json.loads(r1.stdout)
    assert d1["version"] == 1 and d1["command"] == "kill" and d1["status"] == "ok", d1
    assert d1["results"][0]["outcome"] == "killed", d1
    assert d1["results"][0]["final_signal"] == "SIGINT", d1
    assert d1["results"][0]["stages"] == ["SIGINT"], d1
    p1.wait(timeout=3)
    print("  PASS: cooperative child stops at SIGINT stage 1")

    # 2. Stubborn child ignores SIGINT and SIGTERM -> full bleed to SIGKILL
    ready2 = os.path.join(tmpdir, "stubborn.ready")
    p2 = spawn_py(f"""
import signal, time
signal.signal(signal.SIGINT, signal.SIG_IGN)
signal.signal(signal.SIGTERM, signal.SIG_IGN)
open({ready2!r}, "w").write("ok")
time.sleep(30)
""")
    wait_file(ready2)
    r2 = run_garrote("--timeout", "400ms", "--json", str(p2.pid))
    assert r2.returncode == 0, f"stubborn rc={r2.returncode} stdout={r2.stdout} stderr={r2.stderr}"
    d2 = json.loads(r2.stdout)
    assert d2["status"] == "ok", d2
    assert d2["results"][0]["outcome"] == "killed", d2
    assert d2["results"][0]["final_signal"] == "SIGKILL", d2
    # On Linux SigIgn skips SIGINT; on macOS full SIGINT -> SIGTERM -> SIGKILL
    if sys.platform == "darwin":
        assert d2["results"][0]["stages"] == ["SIGINT", "SIGTERM", "SIGKILL"], d2
    else:
        assert d2["results"][0]["stages"] in (["SIGTERM", "SIGKILL"], ["SIGINT", "SIGTERM", "SIGKILL"]), d2
    p2.wait(timeout=3)
    print("  PASS: stubborn child escalates to SIGKILL with --timeout 400ms")

    # 3. Reload signal -s USR1 is fire-and-forget and leaves child alive
    ready3 = os.path.join(tmpdir, "usr1.ready")
    got3 = os.path.join(tmpdir, "usr1.got")
    p3 = spawn_py(f"""
import signal, time
def on_usr1(s, f):
    open({got3!r}, "w").write("GOT_USR1")
signal.signal(signal.SIGUSR1, on_usr1)
open({ready3!r}, "w").write("ok")
time.sleep(30)
""")
    wait_file(ready3)
    t0 = time.monotonic()
    r3 = run_garrote("-s", "USR1", "--json", str(p3.pid))
    elapsed = time.monotonic() - t0
    assert r3.returncode == 0, f"usr1 rc={r3.returncode} stdout={r3.stdout} stderr={r3.stderr}"
    assert elapsed < 1.0, f"-s USR1 took too long: {elapsed:.2f}s"
    d3 = json.loads(r3.stdout)
    assert d3["results"][0]["outcome"] == "signal_sent", d3
    assert d3["results"][0]["final_signal"] == "SIGUSR1", d3
    assert wait_file(got3) == "GOT_USR1"
    assert p3.poll() is None, "child should still be alive after USR1"
    p3.kill()
    p3.wait(timeout=3)
    print("  PASS: -s USR1 fire-and-forget delivered without waiting")

    # 4. Forking parent WITHOUT --tree kills only parent; children survive
    kids_file4 = os.path.join(tmpdir, "kids4.txt")
    p4 = spawn_py(f"""
import subprocess, sys, time
c1 = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
c2 = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
open({kids_file4!r}, "w").write(f"{{c1.pid}} {{c2.pid}}")
time.sleep(30)
""")
    c4_pids = [int(x) for x in wait_file(kids_file4).split()]
    r4 = run_garrote("--timeout", "400ms", str(p4.pid))
    assert r4.returncode == 0, f"notree rc={r4.returncode} stderr={r4.stderr}"
    p4.wait(timeout=3)
    assert is_alive(c4_pids[0]) and is_alive(c4_pids[1]), "children should survive without --tree"
    for cp in c4_pids:
        os.kill(cp, signal.SIGKILL)
    print("  PASS: forking parent without --tree kills only parent")

    # 5. Forking parent WITH --tree kills parent AND both children
    kids_file5 = os.path.join(tmpdir, "kids5.txt")
    p5 = spawn_py(f"""
import signal, subprocess, sys, time
signal.signal(signal.SIGINT, signal.SIG_IGN)
c1 = subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(30)"])
c2 = subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(30)"])
open({kids_file5!r}, "w").write(f"{{c1.pid}} {{c2.pid}}")
time.sleep(30)
""")
    c5_pids = [int(x) for x in wait_file(kids_file5).split()]
    r5 = run_garrote("--tree", "--timeout", "400ms", str(p5.pid))
    assert r5.returncode == 0, f"tree rc={r5.returncode} stderr={r5.stderr}"
    p5.wait(timeout=3)
    # Give kernel a brief moment to clean up exited children
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline and (is_alive(c5_pids[0]) or is_alive(c5_pids[1])):
        time.sleep(0.05)
    assert not is_alive(c5_pids[0]) and not is_alive(c5_pids[1]), f"tree children survived: {c5_pids}"
    print("  PASS: forking parent with --tree kills entire subtree")

    # 6. Ephemeral TCP port holder + list --ports --json + kill + re-bind verification
    port_file = os.path.join(tmpdir, "port.txt")
    p6 = spawn_py(f"""
import socket, time
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", 0))
s.listen(5)
port = s.getsockname()[1]
open({port_file!r}, "w").write(str(port))
time.sleep(30)
""")
    port = int(wait_file(port_file))

    rl = run_garrote("list", "--ports", "--json")
    assert rl.returncode == 0, f"list --ports rc={rl.returncode} stderr={rl.stderr}"
    dl = json.loads(rl.stdout)
    assert dl["version"] == 1 and dl["command"] == "list" and dl["status"] == "ok", dl
    matched_proc = [pr for pr in dl["processes"] if pr["pid"] == p6.pid]
    assert len(matched_proc) == 1, f"expected pid {p6.pid} in list --ports: {dl}"
    assert f"tcp:{port}" in matched_proc[0]["ports"], matched_proc[0]

    rk = run_garrote(f":{port}", "--json")
    assert rk.returncode == 0, f"kill port rc={rk.returncode} stdout={rk.stdout} stderr={rk.stderr}"
    dk = json.loads(rk.stdout)
    assert dk["status"] == "ok" and dk["results"][0]["pid"] == p6.pid, dk
    p6.wait(timeout=3)

    # Verify port is immediately re-bindable
    test_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        test_sock.bind(("127.0.0.1", port))
    finally:
        test_sock.close()
    print(f"  PASS: ephemeral TCP :{port} discovered via list --ports --json, killed, and re-bound")

    # 7. Guardrails (pid 1, pid:-1, ancestor/self pid, invalid --json)
    rg1 = run_garrote("1")
    assert rg1.returncode == 2, f"garrote 1 rc={rg1.returncode}"

    rg2 = run_garrote("pid:-1")
    assert rg2.returncode == 2, f"garrote pid:-1 rc={rg2.returncode}"

    rg3 = run_garrote("--all-states", "--json", ":3000")
    assert rg3.returncode == 2, f"garrote --all-states --json rc={rg3.returncode}"
    dg3 = json.loads(rg3.stdout)
    assert dg3["version"] == 1 and dg3["command"] == "error" and dg3["status"] == "invalid_args", dg3

    # Target our own Python PID (ancestor of garrote!)
    my_pid = os.getpid()
    rg4 = run_garrote("--json", f"pid:{my_pid}")
    assert rg4.returncode == 3, f"ancestor guardrail rc={rg4.returncode} stdout={rg4.stdout}"
    dg4 = json.loads(rg4.stdout)
    assert dg4["status"] == "partial_error", dg4
    assert dg4["results"][0]["outcome"] == "blocked_guardrail", dg4
    print("  PASS: guardrails block pid 1, pid:-1, unsupported --all-states, and ancestor PID")

    # 8. Non-TTY ambiguity -> exit code 4 + valid JSON, processes untouched
    token = f"garrote_e2e_ambig_{os.getpid()}"
    pa1 = spawn_py("import time; time.sleep(30)", [token, "1"])
    pa2 = spawn_py("import time; time.sleep(30)", [token, "2"])
    time.sleep(0.1)
    ra = run_garrote("--full", "--json", token)
    assert ra.returncode == 4, f"ambig rc={ra.returncode} stdout={ra.stdout} stderr={ra.stderr}"
    da = json.loads(ra.stdout)
    assert da["version"] == 1 and da["command"] == "kill" and da["status"] == "needs_confirmation", da
    assert len(da["results"]) == 2, da
    assert pa1.poll() is None and pa2.poll() is None, "ambiguous processes must not be killed"
    pa1.kill(); pa1.wait(timeout=3)
    pa2.kill(); pa2.wait(timeout=3)
    print("  PASS: non-TTY ambiguity returns exit code 4 with valid JSON and sends 0 signals")

    # 9. Live Ctrl-C (SIGINT) interrupts bleed promptly -> exit code 130
    ready9 = os.path.join(tmpdir, "ctrlc.ready")
    p9 = spawn_py(f"""
import signal, time
signal.signal(signal.SIGINT, signal.SIG_IGN)
signal.signal(signal.SIGTERM, signal.SIG_IGN)
open({ready9!r}, "w").write("ok")
time.sleep(30)
""")
    wait_file(ready9)
    t0 = time.monotonic()
    gp = subprocess.Popen(
        [garrote, "--timeout", "4s", "--json", str(p9.pid)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    time.sleep(0.25)
    gp.send_signal(signal.SIGINT)
    out9, err9 = gp.communicate(timeout=3)
    elapsed9 = time.monotonic() - t0
    assert gp.returncode == 130, f"ctrl-c rc={gp.returncode} out={out9} err={err9}"
    assert elapsed9 < 1.5, f"ctrl-c did not interrupt promptly: {elapsed9:.2f}s"
    d9 = json.loads(out9)
    assert d9["status"] == "interrupted", d9
    p9.kill(); p9.wait(timeout=3)
    print("  PASS: live Ctrl-C interrupts bleed promptly with exit code 130 and JSON report")

finally:
    for p in children:
        if p.poll() is None:
            try:
                p.kill()
                p.wait(timeout=2)
            except Exception:
                pass

print("ALL LIVE E2E TESTS PASSED!")
PY
