import json
import struct
import subprocess
from pathlib import Path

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
    )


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
    ask(v, "revoke")
    send(w, {"v": 1, "id": 4, "op": "search", "input": term})
    assert not parse(w)["ok"] and cli(term).returncode == 1
    send(w, {"v": 1, "id": 5, "op": "close"})
    assert parse(w)["closed"]
    assert w.wait(timeout=5) == 0
    assert v.stdin is not None
    v.stdin.write("stop\n")
    v.stdin.close()
    assert v.wait(timeout=5) == 0
    print(
        "actual pinned framed worker and readonly CLI exact g18, singleton writer, committed pending, actual SIGKILL/reopen canonical WAL+FTS, revoke both, cleanup: PASS"
    )
finally:
    for child in (w, v):
        if child and child.poll() is None:
            child.kill()
            child.wait(timeout=5)
