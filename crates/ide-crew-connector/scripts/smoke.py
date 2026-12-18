#!/usr/bin/env python3
"""Offline native lifecycle smoke: never sends Connect or Chat; Status only reads a pre-disconnected profile."""
import argparse
import json
import os
import pathlib
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser()
parser.add_argument("--executable", type=pathlib.Path, required=True)
args = parser.parse_args()
executable = args.executable.resolve(strict=True)
with tempfile.TemporaryDirectory(prefix="coldwave-crew-offline-") as temporary:
    root = pathlib.Path(temporary)
    project = root / "project"
    state = root / "state"
    project.mkdir(mode=0o700)
    state.mkdir(mode=0o700)
    command = [str(executable), "--project", str(project), "--state-dir", str(state)]
    # A reserved test name: it never resolves, and no command here navigates to it.
    env = {**os.environ, "COLDWAVE_CREW_SERVER": "https://crew.example.test"}
    def run(payload=b"", env=env):
        return subprocess.run(command, input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, env=env)
    unset = run(env={k: v for k, v in os.environ.items() if k != "COLDWAVE_CREW_SERVER"})
    assert unset.returncode != 0 and unset.stdout == b"" and b"Not connected" in unset.stderr, "No server must stop the connector at once"
    eof = run()
    assert eof.returncode == 0 and eof.stdout == b"", (eof.returncode, eof.stderr.decode(errors="replace"))
    shutdown = run(b'{"version":1,"id":1,"command":{"kind":"shutdown"}}\n')
    assert shutdown.returncode == 0, shutdown.stderr.decode(errors="replace")
    assert json.loads(shutdown.stdout) == {"version": 1, "id": 1, "result": {"kind": "done"}}
    for payload in [b'{"version":1,"id":1,"command":{"kind":"status","url":"https://other.example"}}\n', b"x" * 65537, b"{}"]:
        invalid = run(payload)
        assert invalid.returncode == 0 and invalid.stdout == b"", "Malformed input must close without navigation or replies"
    owner = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    try:
        time.sleep(0.5)
        assert owner.poll() is None, "Session owner exited before EOF"
        competing = run()
        assert competing.returncode != 0 and b"Another connector owns" in competing.stderr
    finally:
        owner.stdin.close()
        owner.stdin = None
        output, errors = owner.communicate(timeout=15)
        assert owner.returncode == 0 and output == b"", errors.decode(errors="replace")
    reopened = run()
    assert reopened.returncode == 0, "EOF must release the profile lock"
    # Simulate the durable local half of a failed network logout. Status must not
    # navigate to Crew or silently restore the still-existing WebKit profile.
    (state / "crew-disconnected").write_text("disconnected\n")
    blocked = run(b'{"version":1,"id":1,"command":{"kind":"status"}}\n')
    assert blocked.returncode == 0, blocked.stderr.decode(errors="replace")
    assert json.loads(blocked.stdout)["result"] == {"kind":"status", "status":{"state":"signed-out", "account":None}}
    assert (state / "crew-disconnected").read_text() == "disconnected\n"
print("PASS: no-server exit, packaged EOF, typed shutdown, malformed/oversized input, exclusive profile, lock recovery, disconnected profile restart; no Crew navigation")
