#!/usr/bin/env bash
set -euo pipefail

GARROTE="${1:-./garrote}"
if [ ! -x "$GARROTE" ]; then
  echo "error: garrote binary not found or not executable at: $GARROTE" >&2
  exit 1
fi
GARROTE="$(cd "$(dirname "$GARROTE")" && pwd)/$(basename "$GARROTE")"

TMPDIR_E2E="$(mktemp -d "${TMPDIR:-/tmp}/garrote-e2e.XXXXXX")"

cleanup() {
  rm -rf "$TMPDIR_E2E"
}
trap cleanup EXIT

echo "Running live E2E tests against $GARROTE"

env -u PYTHONOPTIMIZE python3 - "$GARROTE" "$TMPDIR_E2E" <<'PY'
import fcntl
import json
import os
import pty
import select
import shutil
import signal
import socket
import subprocess
import sys
import termios
import time

garrote = sys.argv[1]
tmpdir = sys.argv[2]
children = []
extra_pids = {}

def require(cond, msg):
    if not cond:
        raise RuntimeError(msg)

def kill_if_token_matches(pid, token):
    try:
        cmd = subprocess.check_output(
            ["ps", "-ww", "-p", str(pid), "-o", "command="],
            stderr=subprocess.DEVNULL,
            text=True,
        )
    except Exception:
        return
    if token in cmd:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass

def spawn_py(code, extra_args=None, env=None):
    cmd = [sys.executable, "-c", code] + (extra_args or [])
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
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

def wait_zombie_state(pid, timeout=3.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        out = subprocess.check_output(
            ["ps", "-o", "state=", "-p", str(pid)],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out.startswith("Z"):
            return True
        time.sleep(0.02)
    return False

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
    # On Linux SigIgn strictly skips SIGINT; on macOS full SIGINT -> SIGTERM -> SIGKILL
    if sys.platform == "darwin":
        assert d2["results"][0]["stages"] == ["SIGINT", "SIGTERM", "SIGKILL"], d2
    else:
        assert d2["results"][0]["stages"] == ["SIGTERM", "SIGKILL"], d2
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
    tok4 = f"garrote_e2e_notree_{os.getpid()}"
    p4 = spawn_py(f"""
import subprocess, sys, time
c1 = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", {tok4!r}, "1"])
c2 = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", {tok4!r}, "2"])
open({kids_file4!r}, "w").write(f"{{c1.pid}} {{c2.pid}}")
time.sleep(30)
""")
    c4_pids = [int(x) for x in wait_file(kids_file4).split()]
    for cp in c4_pids:
        extra_pids[cp] = tok4
    r4 = run_garrote("--timeout", "400ms", str(p4.pid))
    assert r4.returncode == 0, f"notree rc={r4.returncode} stderr={r4.stderr}"
    p4.wait(timeout=3)
    assert is_alive(c4_pids[0]) and is_alive(c4_pids[1]), "children should survive without --tree"
    for cp in c4_pids:
        kill_if_token_matches(cp, tok4)
        extra_pids.pop(cp, None)
    print("  PASS: forking parent without --tree kills only parent")

    # 5. Forking parent WITH --tree kills parent AND both children
    kids_file5 = os.path.join(tmpdir, "kids5.txt")
    tok5 = f"garrote_e2e_tree_{os.getpid()}"
    p5 = spawn_py(f"""
import signal, subprocess, sys, time
signal.signal(signal.SIGINT, signal.SIG_IGN)
c1 = subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(30)", {tok5!r}, "1"])
c2 = subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(30)", {tok5!r}, "2"])
open({kids_file5!r}, "w").write(f"{{c1.pid}} {{c2.pid}}")
time.sleep(30)
""")
    c5_pids = [int(x) for x in wait_file(kids_file5).split()]
    for cp in c5_pids:
        extra_pids[cp] = tok5
    r5 = run_garrote("--tree", "--timeout", "400ms", str(p5.pid))
    assert r5.returncode == 0, f"tree rc={r5.returncode} stderr={r5.stderr}"
    p5.wait(timeout=3)
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline and (is_alive(c5_pids[0]) or is_alive(c5_pids[1])):
        time.sleep(0.05)
    assert not is_alive(c5_pids[0]) and not is_alive(c5_pids[1]), f"tree children survived: {c5_pids}"
    for cp in c5_pids:
        extra_pids.pop(cp, None)
    print("  PASS: forking parent with --tree kills entire subtree")

    # 6. Ephemeral TCP LISTEN holder: mandatory dual-stack reservation, port discovery + dry-run plan + PID-restricted kill + re-bind
    port_file = os.path.join(tmpdir, "port.txt")
    p6 = spawn_py(f"""
import re, socket, subprocess, sys, time
sockets = []
port = None
v4_addrs = {{"127.0.0.1"}}
v6_addrs = {{"::1"}}
if sys.platform == "darwin":
    out = subprocess.check_output(["ifconfig"], text=True)
    for line in out.splitlines():
        m4 = re.match(r"\\s+inet (\\d+\\.\\d+\\.\\d+\\.\\d+)\\b", line)
        if m4:
            v4_addrs.add(m4.group(1))
        m6 = re.match(r"\\s+inet6 ([0-9a-fA-F:]+)(?:%[^\\s]+)?\\b", line)
        if m6 and not m6.group(1).lower().startswith("fe80:"):
            v6_addrs.add(m6.group(1))

for _ in range(32):
    bound = []
    try:
        s4w = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if sys.platform == "darwin":
            s4w.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s4w.bind(("0.0.0.0", 0))
        cand = s4w.getsockname()[1]
        s4w.listen(5)
        bound.append(s4w)

        s6w = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
        s6w.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        if sys.platform == "darwin":
            s6w.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s6w.bind(("::", cand))
        s6w.listen(5)
        bound.append(s6w)

        if sys.platform == "darwin":
            for ip in sorted(v4_addrs):
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind((ip, cand))
                s.listen(5)
                bound.append(s)
            for ip in sorted(v6_addrs):
                s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
                s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind((ip, cand))
                s.listen(5)
                bound.append(s)

        sockets = bound
        port = cand
        break
    except OSError:
        for s in bound:
            s.close()
if port is None:
    sys.exit(1)
open({port_file!r}, "w").write(str(port))
time.sleep(30)
""")
    port = int(wait_file(port_file))

    rl = run_garrote("list", "--ports", "--json")
    require(rl.returncode == 0, f"list --ports rc={rl.returncode} stderr={rl.stderr}")
    dl = json.loads(rl.stdout)
    require(dl["version"] == 1 and dl["command"] == "list" and dl["status"] == "ok", f"bad list payload: {dl}")
    matched_proc = [pr for pr in dl["processes"] if pr["pid"] == p6.pid]
    require(len(matched_proc) == 1, f"expected pid {p6.pid} in list --ports: {dl}")
    require(f"tcp:{port}" in matched_proc[0]["ports"], f"missing tcp:{port} in {matched_proc[0]}")

    # Verify exclusive port discovery and kill-plan resolution via :port (never disabled by PYTHONOPTIMIZE)
    rp_check = run_garrote("list", "--ports", "--json", f":{port}")
    require(rp_check.returncode == 0, f"exclusive port check rc={rp_check.returncode} stderr={rp_check.stderr}")
    dp_check = json.loads(rp_check.stdout)
    require(dp_check["hidden_ports"] == [], f"unexpected hidden listener on :{port}: {dp_check}")
    require([pr["pid"] for pr in dp_check["processes"]] == [p6.pid], f"unrelated listener on :{port}: {dp_check}")

    r_dry = run_garrote("--dry-run", "--json", f":{port}")
    require(r_dry.returncode == 0, f"dry-run port rc={r_dry.returncode} stdout={r_dry.stdout} stderr={r_dry.stderr}")
    d_dry = json.loads(r_dry.stdout)
    require(d_dry["status"] == "dry_run" and d_dry["dry_run"] is True, f"bad dry-run status: {d_dry}")
    require(len(d_dry["results"]) == 1 and d_dry["results"][0]["pid"] == p6.pid, f"unexpected dry-run target: {d_dry}")
    require(d_dry["results"][0]["outcome"] == "would_kill", f"unexpected dry-run outcome: {d_dry}")

    # Terminate strictly by verified fixture PID so live E2E never dispatches unrestricted port signals on shared hosts
    rk = run_garrote(f"pid:{p6.pid}", "--json")
    require(rk.returncode == 0, f"kill fixture pid rc={rk.returncode} stdout={rk.stdout} stderr={rk.stderr}")
    dk = json.loads(rk.stdout)
    require(dk["status"] == "ok", f"bad kill status: {dk}")
    require(len(dk["results"]) == 1 and dk["results"][0]["pid"] == p6.pid, f"bad kill results: {dk}")
    p6.wait(timeout=3)

    # Verify port is immediately re-bindable on both IPv4 and IPv6
    test_s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    test_s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        test_s4.bind(("0.0.0.0", port))
        test_s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        test_s6.bind(("::", port))
    finally:
        test_s4.close()
        test_s6.close()
    print(f"  PASS: ephemeral TCP :{port} discovered via list/dry-run, killed by verified PID, and re-bound dual-stack")

    # 7. Guardrails (pid 1, pid:-1, ancestor/self pid, invalid --json)
    rg1 = run_garrote("1")
    assert rg1.returncode == 2, f"garrote 1 rc={rg1.returncode}"

    rg2 = run_garrote("pid:-1")
    assert rg2.returncode == 2, f"garrote pid:-1 rc={rg2.returncode}"

    rg3 = run_garrote("--all-states", "--json", ":3000")
    assert rg3.returncode == 2, f"garrote --all-states --json rc={rg3.returncode}"
    dg3 = json.loads(rg3.stdout)
    assert dg3["version"] == 1 and dg3["command"] == "error" and dg3["status"] == "invalid_args", dg3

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

    # 10. Empty argv[0] & full-KERN_ARGMAX MUST NOT leak envp + >65536-byte cmdline stays intact
    cc_bin = shutil.which("cc") or shutil.which("clang")
    assert cc_bin, "C compiler (cc/clang) required for empty-argv0 E2E fixture"
    helper_src = os.path.join(tmpdir, "sleeper.c")
    helper_bin = os.path.join(tmpdir, "sleeper")
    with open(helper_src, "w") as hf:
        hf.write(
            "#include <string.h>\n"
            "#include <unistd.h>\n"
            "int main(int argc, char **argv) {\n"
            "    if (argc == 3 && strcmp(argv[1], \"--reexec-empty-argv0\") == 0) {\n"
            "        char *child_argv[] = {\"\", argv[2], NULL};\n"
            "        execv(argv[0], child_argv);\n"
            "        _exit(127);\n"
            "    }\n"
            "    if (argc >= 1 && argv[0][0] == '\\0') {\n"
            "        if (write(1, \"ok\\n\", 3) < 0) {\n"
            "            _exit(126);\n"
            "        }\n"
            "    }\n"
            "    pause();\n"
            "    return 0;\n"
            "}\n"
        )
    subprocess.check_call([cc_bin, "-O0", helper_src, "-o", helper_bin])

    canary_env = {"PATH": "/usr/bin:/bin", "GARROTE_SECRET_CANARY": "leak_check"}
    p10 = subprocess.Popen(
        [helper_bin, "--reexec-empty-argv0", "garrote_empty_argv0_marker"],
        env=canary_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    children.append(p10)
    assert p10.stdout is not None and p10.stdout.readline() == b"ok\n", "empty-argv0 helper failed to re-exec"
    r10 = run_garrote("list", "--json", f"pid:{p10.pid}")
    assert r10.returncode == 0, f"empty argv0 rc={r10.returncode} out={r10.stdout} err={r10.stderr}"
    assert "GARROTE_SECRET_CANARY" not in r10.stdout, f"ENVP LEAKED: {r10.stdout}"
    assert "leak_check" not in r10.stdout, f"ENVP VALUE LEAKED: {r10.stdout}"
    assert "PATH=" not in r10.stdout, f"ENVP PATH LEAKED: {r10.stdout}"
    d10 = json.loads(r10.stdout)
    assert len(d10["processes"]) == 1 and d10["processes"][0]["pid"] == p10.pid, d10
    assert d10["processes"][0]["cmdline"] == " garrote_empty_argv0_marker", d10
    p10.kill(); p10.wait(timeout=3)

    big_sentinel = "GARROTE_BIGARG_TAIL_SENTINEL"
    big_arg = ("x" * 70000) + big_sentinel
    ready10b = os.path.join(tmpdir, "bigarg.ready")
    p10b = spawn_py(f'import time; open({ready10b!r}, "w").write("ok"); time.sleep(30)', [big_arg])
    wait_file(ready10b)
    r10b = run_garrote("list", "--json", f"pid:{p10b.pid}")
    assert r10b.returncode == 0, f"bigarg rc={r10b.returncode} stderr={r10b.stderr}"
    d10b = json.loads(r10b.stdout)
    assert len(d10b["processes"]) == 1, d10b
    assert big_sentinel in d10b["processes"][0]["cmdline"], "cmdline >65536 bytes was truncated"
    p10b.kill(); p10b.wait(timeout=3)

    if sys.platform == "darwin":
        import ctypes
        libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
        argmax_val = int(subprocess.check_output(["sysctl", "-n", "kern.argmax"], text=True).strip())
        # Fill env on non-SIP helper until sysctl(KERN_PROCARGS2) returns full KERN_ARGMAX (front-truncated)
        p10c = None
        hit_full_argmax = False
        for delta in (350, 400, 450, 500, 550, 600, 700, 800):
            pad = argmax_val - delta
            if pad <= 64:
                continue
            half = pad // 2
            big_env = {
                "PATH": "/usr/bin:/bin",
                "A": "X" * half,
                "GARROTE_ARGMAX_ENV_CANARY": "TOPSECRET_" + ("Y" * (pad - half)),
            }
            try:
                cand = subprocess.Popen(
                    [helper_bin, "arg1"],
                    env=big_env,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except OSError:
                continue
            children.append(cand)
            time.sleep(0.05)
            probe_buf = ctypes.create_string_buffer(argmax_val)
            probe_sz = ctypes.c_size_t(argmax_val)
            ret = libc.sysctl((ctypes.c_int * 3)(1, 49, cand.pid), 3, probe_buf, ctypes.byref(probe_sz), None, 0)
            if ret == 0 and probe_sz.value == argmax_val:
                p10c = cand
                hit_full_argmax = True
                break
            cand.kill(); cand.wait(timeout=3)
        assert p10c is not None and hit_full_argmax, "failed to reproduce full-KERN_ARGMAX front-truncated buffer"
        r10c = run_garrote("list", "--json", f"pid:{p10c.pid}")
        assert r10c.returncode == 0, f"argmax fixture rc={r10c.returncode} stderr={r10c.stderr}"
        assert "GARROTE_ARGMAX_ENV_CANARY" not in r10c.stdout, f"ARGMAX ENVP KEY LEAKED: {r10c.stdout[:200]}"
        assert "TOPSECRET_" not in r10c.stdout, f"ARGMAX ENVP VALUE LEAKED: {r10c.stdout[:200]}"
        assert "XXXXX" not in r10c.stdout, f"ARGMAX ENVP PAYLOAD LEAKED: {r10c.stdout[:200]}"
        d10c = json.loads(r10c.stdout)
        assert len(d10c["processes"]) == 1 and d10c["processes"][0]["cmdline"] == "", d10c
        p10c.kill(); p10c.wait(timeout=3)

    print("  PASS: empty argv[0] & full-KERN_ARGMAX never leak envp and >65536-byte cmdline stays intact")

    # 11. Live unreaped zombie exits 3 with outcome == "zombie"
    pz = subprocess.Popen([sys.executable, "-c", "pass"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    children.append(pz)
    assert wait_zombie_state(pz.pid), f"child {pz.pid} did not enter zombie state"
    rz = run_garrote("--json", f"pid:{pz.pid}")
    assert rz.returncode == 3, f"zombie rc={rz.returncode} out={rz.stdout} err={rz.stderr}"
    dz = json.loads(rz.stdout)
    assert dz["status"] == "partial_error", dz
    assert len(dz["results"]) == 1 and dz["results"][0]["outcome"] == "zombie", dz
    assert f"ppid={os.getpid()}" in (dz["results"][0]["error"] or ""), dz
    pz.wait(timeout=3)
    print("  PASS: live unreaped zombie returns exit code 3 with outcome 'zombie'")

    # 12. Live PTY Ctrl-C during TTY confirmation prompt exits 130 promptly without Enter
    pty_token = f"garrote_e2e_pty_{os.getpid()}"
    pp1 = spawn_py("import time; time.sleep(30)", [pty_token, "1"])
    pp2 = spawn_py("import time; time.sleep(30)", [pty_token, "2"])
    time.sleep(0.1)
    master_fd, slave_fd = pty.openpty()
    try:
        def setup_ctty():
            os.setsid()
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)

        gp_pty = subprocess.Popen(
            [garrote, "--full", pty_token],
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            preexec_fn=setup_ctty,
            close_fds=True,
        )
        os.close(slave_fd)
        slave_fd = -1

        buf = b""
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline and b"Kill [a]ll" not in buf:
            rlist, _, _ = select.select([master_fd], [], [], 0.1)
            if rlist:
                try:
                    chunk = os.read(master_fd, 4096)
                except OSError:
                    break
                if not chunk:
                    break
                buf += chunk
        assert b"Kill [a]ll" in buf, f"prompt did not appear on PTY: {buf!r}"

        t0 = time.monotonic()
        os.write(master_fd, b"\x03")
        rc_pty = gp_pty.wait(timeout=3.0)
        elapsed_pty = time.monotonic() - t0
        assert rc_pty == 130, f"PTY Ctrl-C rc={rc_pty} output={buf!r}"
        assert elapsed_pty < 1.5, f"PTY Ctrl-C took too long: {elapsed_pty:.2f}s"
        assert pp1.poll() is None and pp2.poll() is None, "prompted processes must not be signaled after Ctrl-C"
    finally:
        if slave_fd >= 0:
            os.close(slave_fd)
        os.close(master_fd)
        pp1.kill(); pp1.wait(timeout=3)
        pp2.kill(); pp2.wait(timeout=3)
    print("  PASS: live PTY Ctrl-C interrupts confirmation prompt promptly without Enter (exit 130)")

finally:
    for p in children:
        if p.poll() is None:
            try:
                p.kill()
                p.wait(timeout=2)
            except Exception:
                pass
        else:
            try:
                p.wait(timeout=1)
            except Exception:
                pass
    for pid, tok in list(extra_pids.items()):
        kill_if_token_matches(pid, tok)

print("ALL LIVE E2E TESTS PASSED!")
PY
