"""Fixed public hosted witness bridge, not an installed worker protocol."""

import json
import os
import resource
import socket
import sys
from pathlib import Path

from worker.pdf_native import MAX_INPUT, MAX_OUTPUT, extract, run_tool


def main() -> None:
    assert len(sys.argv) == 1
    assert os.getuid() == 65532 and Path.cwd() == Path("/src")
    assert {name for _, name in socket.if_nameindex()} == {"lo"}
    assert os.statvfs("/").f_flag & os.ST_RDONLY
    assert os.statvfs("/src").f_flag & os.ST_RDONLY
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    result = extract(raw, Path("/scratch/tmp"), run_tool)
    reply = json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
    assert len(reply) <= MAX_OUTPUT
    sys.stdout.buffer.write(reply)


if __name__ == "__main__":
    main()
