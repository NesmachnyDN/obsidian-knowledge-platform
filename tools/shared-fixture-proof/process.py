import json
import os
import struct
import subprocess
from pathlib import Path
from typing import IO

node = "/work/node-bin"
scope = "public"
base = ["/usr/bin/flock", "-F", "-n", "/work/okp-shared", node, "/work/seed-ready.mjs"]
scratch = "/tmp/okp-child-fixture-HostProof"


def writer(op: str) -> subprocess.Popen[str]:
    return subprocess.Popen(base + [op], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)


def ask(v: subprocess.Popen[str], msg: str) -> None:
    assert v.stdin is not None and v.stdout is not None
    v.stdin.write(msg + "\n")
    v.stdin.flush()
    assert v.stdout.readline().strip() == "done"


def parse(v: subprocess.Popen[bytes]) -> dict[str, object]:
    assert v.stdout is not None
    count = struct.unpack(">I", v.stdout.read(4))[0]
    result: dict[str, object] = json.loads(v.stdout.read(count))
    return result


def send(v: subprocess.Popen[bytes], msg: dict[str, object]) -> None:
    assert v.stdin is not None
    data = json.dumps(msg).encode()
    v.stdin.write(struct.pack(">I", len(data)) + data)
    v.stdin.flush()


def cli(input: dict[str, object]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [node, "/work/tools/fixture-shared-cli.mjs", scope],
        input=json.dumps(input),
        capture_output=True,
        text=True,
        timeout=5,
    )


def worker() -> subprocess.Popen[bytes]:
    return subprocess.Popen(
        [node, "/work/tools/fixture-shared-worker.mjs", scratch, scope],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


def prepared(stream: IO[bytes] | None) -> None:
    assert stream is not None
    for line in stream:
        if line == b"PRE-DISCLOSURE-READY\n":
            return
    raise AssertionError("Reader exited before checkpoint")


assert (
    subprocess.run(
        [node, "/work/seed-ready.mjs", "create"],
        input="",
        text=True,
        capture_output=True,
        timeout=5,
    ).returncode
    == 1
)
v = writer("create")
w = None
q: subprocess.Popen[bytes] | None = None
try:
    assert v.stdout is not None and v.stdout.readline().strip() == "ready"
    assert (
        subprocess.run(
            base + ["reuse"], input="", text=True, capture_output=True, timeout=5
        ).returncode
        == 1
    )
    w = worker()
    assert parse(w)["ready"]
    term: dict[str, object] = {"term": "UTF8-ANCHOR", "predicate": None, "limit": 5}
    send(w, {"v": 1, "id": 1, "op": "search", "input": term})
    r = parse(w)
    expected = json.loads(cli(term).stdout)
    assert r["hits"] == expected and len(expected) == 1
    assert (expected[0]["sourceId"], expected[0]["start"], expected[0]["end"]) == ("g18", 22, 48)
    assert Path("/work/okp-shared/fixture.sqlite-wal").is_file()
    ask(v, "pending")
    send(w, {"v": 1, "id": 2, "op": "search", "input": term})
    assert parse(w)["hits"] == json.loads(cli(term).stdout) == []
    v.kill()
    assert v.wait(timeout=5) == -9
    v = writer("reuse")
    assert v.stdout is not None and v.stdout.readline().strip() == "ready"
    send(w, {"v": 1, "id": 3, "op": "search", "input": term})
    assert parse(w)["hits"] == json.loads(cli(term).stdout) == []
    other: dict[str, object] = {"term": "alpha", "predicate": None, "limit": 5}
    assert json.loads(cli(other).stdout), "checkpoint requires prepared evidence"
    for role in ("cli", "worker"):
        os.mkfifo("/work/disclosure-release-" + role, 0o600)
    Path("/work/pre-disclosure-control").touch(exist_ok=False)
    q = subprocess.Popen(
        [node, "/work/tools/fixture-shared-cli.mjs", scope],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert q.stdin is not None
    q.stdin.write(json.dumps(other).encode())
    q.stdin.close()
    send(w, {"v": 1, "id": 4, "op": "search", "input": other})
    prepared(q.stderr)
    prepared(w.stderr)
    ask(v, "revoke")
    for role in ("cli", "worker"):
        with Path("/work/disclosure-release-" + role).open("wb") as release:
            release.write(b"1")
    assert q.wait(timeout=5) == 1
    assert q.stdout is not None and q.stdout.read() == b""
    absent = parse(w)
    assert not absent["ok"] and "hits" not in absent
    Path("/work/pre-disclosure-control").unlink()
    send(w, {"v": 1, "id": 5, "op": "close"})
    assert parse(w)["closed"]
    assert w.wait(timeout=5) == 0
    assert v.stdin is not None
    v.stdin.write("stop\n")
    v.stdin.close()
    assert v.wait(timeout=5) == 0
    print(
        "actual pinned framed worker and readonly CLI exact g18, singleton writer, committed pending, actual SIGKILL/reopen canonical WAL+FTS, deterministic pre-disclosure revoke on both reader links, cleanup: PASS"
    )
finally:
    for child in (q, w, v):
        if child and child.poll() is None:
            child.kill()
            child.wait(timeout=5)
