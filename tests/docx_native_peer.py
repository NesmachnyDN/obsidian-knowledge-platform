"""Fixed synthetic hosted admission bridge, not an installed worker protocol."""

import hashlib
import json
import os
import resource
import sys
from pathlib import Path

from tests.check_p1b_docx import authority, native_inventory
from worker.docx_native import extract


def main() -> None:
    assert len(sys.argv) == 1
    assert os.getuid() == 65532 and Path.cwd() == Path("/src")
    assert all(os.statvfs(p).f_flag & os.ST_RDONLY for p in ("/", "/src", "/input"))
    resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
    native_inventory()
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
    raw = sys.stdin.buffer.read(65537)
    identity = (len(raw), hashlib.sha256(raw).hexdigest())
    if identity not in {(s["bytes"], s["sha256"]) for s in authority().values()}:
        raise ValueError("fixture-not-admitted")
    reply = json.dumps(extract(raw), ensure_ascii=False, allow_nan=False).encode("utf-8")
    native_inventory()
    assert len(reply) <= 1024 * 1024
    sys.stdout.buffer.write(reply)


if __name__ == "__main__":
    main()
