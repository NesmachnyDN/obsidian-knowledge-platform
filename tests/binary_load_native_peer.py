"""Fixed public hosted native witness, not a product worker."""

import hashlib
import json
import os
import resource
import socket
import sys
from pathlib import Path
from typing import Any

from tests.check_p1b_docx import native_inventory
from worker import docx_native, pdf_native

AUTHORITY = Path(__file__).parent / "fixtures/p1b-binary-load/native100.json"
PIN = "fbc0c9e01fda94ea4a478871980874f585af6818e696f287f3c4ea19c4c3e83c"


LARGE_AUTHORITY = AUTHORITY.with_name("native1000.json")
LARGE_PIN = "e15a6b8334c6416b54aba3eb7746d0695f3bddb263170ad4b6a4611ef285ed1e"
SCALE_AUTHORITY = AUTHORITY.with_name("native10000.json")
SCALE_PIN = "483e274877fc14ee345331d8a07a538ed209940037de698ca1d42f4321544986"
MODES = {
    "chore/okp-public-binary-load-run": 100,
    "chore/okp-public-binary-load-1000-run": 1000,
    "chore/okp-public-binary-load-10000-run": 10000,
}


def admit(raw: bytes, kind: str, size: int = 100) -> None:
    if kind not in ("pdf", "docx") or not 0 < len(raw) <= pdf_native.MAX_INPUT:
        raise ValueError("fixture-not-admitted")
    authorities = {
        100: (AUTHORITY, PIN),
        1000: (LARGE_AUTHORITY, LARGE_PIN),
        10000: (SCALE_AUTHORITY, SCALE_PIN),
    }
    if size not in authorities:
        raise ValueError("fixture-not-admitted")
    path, pin = authorities[size]
    frozen = path.read_bytes()
    if hashlib.sha256(frozen).hexdigest() != pin:
        raise ValueError("invalid-authority")
    docs: dict[str, Any] = json.loads(frozen)
    identity = {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
    if not any(docs[f"load-{kind}-{i:06d}.{kind}"] == identity for i in range(size // 20)):
        raise ValueError("fixture-not-admitted")


def main() -> None:
    if sys.argv[1:] not in (["pdf"], ["docx"]):
        raise ValueError("fixture-not-admitted")
    kind = sys.argv[1]
    assert os.getuid() == 65532 and Path.cwd() == Path("/src")
    assert {name for _, name in socket.if_nameindex()} == {"lo"}
    assert all(os.statvfs(p).f_flag & os.ST_RDONLY for p in ("/", "/src", "/input"))
    resource.setrlimit(resource.RLIMIT_FSIZE, (pdf_native.MAX_OUTPUT, pdf_native.MAX_OUTPUT))
    cpu = 10 if kind == "pdf" else 5
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
    raw = sys.stdin.buffer.read(pdf_native.MAX_INPUT + 1)
    size = MODES.get(os.environ.get("MODE", ""))
    if size is None:
        raise ValueError("fixture-not-admitted")
    admit(raw, kind, size)
    if kind == "pdf":
        result = pdf_native.extract(raw, Path("/scratch/tmp"), pdf_native.run_tool)
    else:
        native_inventory()
        result = docx_native.extract(raw)
        native_inventory()
    reply = json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
    assert len(reply) <= pdf_native.MAX_OUTPUT
    sys.stdout.buffer.write(reply)


if __name__ == "__main__":
    main()
