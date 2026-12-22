"""One fixed, bounded DOCX scale reply on stdin/stdout of the native sandbox."""

import hashlib
import json
from typing import BinaryIO

from worker.docx_scale import extract_scale
from worker.docx_scale_package import MAX_INPUT, MiB
from worker.native_runtime import native_inventory

MAX_REPLY = 24 * MiB


def scale_reply(source: BinaryIO, revision: str, expected_bytes: int) -> bytes:
    # The caller binds the exact length and digest before spawning this peer.
    # Read at most one extra byte; the supervisor owns the wall deadline.
    if not 0 < expected_bytes <= MAX_INPUT:
        raise SystemExit(21)
    raw = source.read(expected_bytes + 1)
    if len(raw) < expected_bytes:
        raise SystemExit(20)
    if len(raw) > expected_bytes:
        raise SystemExit(21)
    if hashlib.sha256(raw).hexdigest() != revision:
        raise SystemExit(22)
    native_inventory()
    result = extract_scale(raw)
    native_inventory()
    reply = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode(
        "utf-8"
    )
    if len(reply) > MAX_REPLY:
        raise SystemExit(23)
    return reply
