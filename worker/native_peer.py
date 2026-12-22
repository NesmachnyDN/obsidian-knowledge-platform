"""Fixed bounded native peer; launch only in the independently admitted sandbox."""

import hashlib
import json
import os
import re
import resource
import socket
import sys
from pathlib import Path

from worker import docx_native, pdf_native
from worker.native_runtime import native_inventory


def source_mount() -> None:
    stat = os.statvfs("/src")
    if (
        not stat.f_flag & os.ST_RDONLY
        or not 0 < stat.f_blocks * stat.f_frsize <= 1024**2
        or {p.name for p in Path("/src").iterdir()} != {"worker"}
    ):
        raise ValueError("native-source-mount")


def sandbox() -> None:
    if os.getuid() != 65532 or os.getgid() != 65532:
        raise ValueError("native-uid")
    if Path.cwd() != Path("/src") or {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise ValueError("native-isolation")
    if not all(os.statvfs(p).f_flag & os.ST_RDONLY for p in ("/", "/src", "/src/worker", "/input")):
        raise ValueError("native-mount")
    source_mount()
    if list(Path("/input").iterdir()) or any(
        Path(p).exists()
        for p in (
            "/work",
            "/artifact",
            "/writer.procs",
            "/writer.kill",
            "/writer.events",
            "/native-scope",
            "/native-authority.json",
            "/native-rootfs",
            "/native-input",
        )
    ):
        raise ValueError("native-mount")
    if "CapEff:\t0000000000000000" not in Path("/proc/self/status").read_text():
        raise ValueError("native-capabilities")
    for path, limit in (("/tmp", 64 * 1024**2), ("/scratch", 703 * 1024**2)):
        stat = os.statvfs(path)
        if stat.f_flag & os.ST_RDONLY or not 0 < stat.f_blocks * stat.f_frsize <= limit:
            raise ValueError("native-scratch")
        if list(Path(path).iterdir()):
            raise ValueError("native-scratch")


def prepare(kind: str) -> None:
    fsize = pdf_native.MAX_OUTPUT
    if kind == "pdf-batched-v2":
        from worker import pdf_batched

        fsize = pdf_batched.MAX_SOURCE
    resource.setrlimit(resource.RLIMIT_FSIZE, (fsize, fsize))
    cpu = {"pdf": 10, "docx": 5, "pdf-batched-v2": 45, "docx-scale-v2": 10}[kind]
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
    for line in Path("/opt/docx-native.sha256").read_text().splitlines():
        expected, path = line.split(maxsplit=1)
        with Path(path).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("native-runtime-mismatch")
    for name in ("home", "cache", "tmp"):
        Path("/scratch", name).mkdir(mode=0o700)


def convert(kind: str, raw: bytes) -> bytes:
    if kind not in ("pdf", "docx") or not 0 < len(raw) <= pdf_native.MAX_INPUT:
        raise ValueError("native-input")
    if kind == "pdf":
        result = pdf_native.extract(raw, Path("/scratch/tmp"), pdf_native.run_tool)
    else:
        native_inventory()
        result = docx_native.extract(raw)
        native_inventory()
    reply = json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(reply) > pdf_native.MAX_OUTPUT:
        raise ValueError("native-output")
    return reply


def main() -> None:
    args = sys.argv[1:]
    if args in (["pdf"], ["docx"]):
        sandbox()
        prepare(args[0])
        sys.stdout.buffer.write(convert(args[0], sys.stdin.buffer.read(pdf_native.MAX_INPUT + 1)))
    elif len(args) == 2 and args[0] == "pdf-batched-v2" and re.fullmatch(r"[0-9a-f]{64}", args[1]):
        sandbox()
        prepare(args[0])
        from worker import pdf_batched, pdf_batched_wire

        events = pdf_batched.produce(
            sys.stdin.buffer,
            args[1],
            Path("/scratch/tmp"),
            pdf_batched.run_batched_tool,
            lambda: False,
            certify_failures=True,
        )
        pdf_batched_wire.write_events(events, args[1], sys.stdout.buffer)
    elif (
        len(args) == 3
        and args[0] == "docx-scale-v2"
        and re.fullmatch(r"[0-9a-f]{64}", args[1])
        and re.fullmatch(r"[1-9][0-9]{0,7}", args[2])
    ):
        from worker.docx_scale_package import MAX_INPUT
        from worker.docx_scale_peer import scale_reply

        expected_bytes = int(args[2])
        if expected_bytes > MAX_INPUT:
            raise ValueError("native-input")
        sandbox()
        prepare(args[0])
        sys.stdout.buffer.write(scale_reply(sys.stdin.buffer, args[1], expected_bytes))
    else:
        raise ValueError("native-kind")


if __name__ == "__main__":
    main()
