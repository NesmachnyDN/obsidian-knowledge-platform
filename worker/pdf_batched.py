"""Provisional native PDF evidence producer for a future qualified worker."""

import hashlib
import os
import re
import resource
import signal
import stat
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections.abc import Callable, Generator
from dataclasses import dataclass
from io import BufferedReader
from pathlib import Path
from typing import BinaryIO, Literal

from worker import pdf_native

PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-batched-v2"
MAX_SOURCE = 64 * 1024**2
MAX_PAGES = 1000
BATCH_PAGES = 8
MAX_OUTPUT = 4 * 1024**2
MAX_UNITS = 128000
MAX_EXCERPT = 32 * 1024**2
CHUNK_BYTES = 1024**2


@dataclass(frozen=True)
class PdfBatch:
    """Provisional until a matching successful PdfTerminal; discard on interruption."""

    revision: str
    first_page: int
    last_page: int
    units: tuple[dict[str, object], ...]
    profile: str = PROFILE


@dataclass(frozen=True)
class PdfTerminal:
    revision: str
    outcome: Literal["partial", "failed"]
    reason: str
    pages: int = 0
    units: int = 0
    excerpt_bytes: int = 0
    profile: str = PROFILE


def run_batched_tool(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
    """Single-threaded isolated worker only; lower the inherited file limit for tools."""
    soft, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
    cap = MAX_OUTPUT if soft == resource.RLIM_INFINITY else min(soft, MAX_OUTPUT)
    resource.setrlimit(resource.RLIMIT_FSIZE, (cap, hard))
    try:
        result = pdf_native.run_tool(name, args, scratch, max_output=MAX_OUTPUT)
        if result[0] == -signal.SIGXFSZ:
            raise ValueError("tool-output-limit")
        return result
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, (soft, hard))


def check_cancelled(cancelled: Callable[[], bool]) -> None:
    if cancelled():
        raise ValueError("cancelled")


def stage(source: BinaryIO, path: Path, revision: str, cancelled: Callable[[], bool]) -> None:
    digest = hashlib.sha256()
    size = 0
    with path.open("xb") as staged:
        while True:
            check_cancelled(cancelled)
            data = source.read(min(CHUNK_BYTES, MAX_SOURCE + 1 - size))
            if not data:
                break
            size += len(data)
            if size > MAX_SOURCE:
                raise ValueError("source-limit")
            digest.update(data)
            staged.write(data)
    if not size:
        raise ValueError("source-limit")
    if digest.hexdigest() != revision:
        raise ValueError("revision-mismatch")
    path.chmod(0o400)


def identity(info: os.stat_result) -> tuple[int, ...]:
    if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o222:
        raise ValueError("source-changed")
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def require_identity(path: Path, expected: tuple[int, ...]) -> None:
    if identity(path.lstat()) != expected:
        raise ValueError("source-changed")


# Poppler can emit XML-illegal characters in its unused document metadata.
# Repair only unused title text or quoted name/content values, never body bytes,
# geometry, markup, an entity, or an arbitrary XML parsing error.
HEAD_PREFIX = re.compile(
    rb"""[ \t\r\n]*(?:<\?xml version="1\.0" encoding="UTF-8"\?>[ \t\r\n]*)?"""
    rb"""(?:<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1\.0 Transitional//EN" """
    rb""""http://www\.w3\.org/TR/xhtml1/DTD/xhtml1-transitional\.dtd">[ \t\r\n]*)?"""
    rb"""<html(?: xmlns="http://www\.w3\.org/1999/xhtml")?>[ \t\r\n]*"""
)
# Match one element at a time so a rejected suffix cannot retain a stack
# of backtracking positions for every preceding element. Each possessive
# field stops at a delimiter that cannot belong to its value.
HEAD_METADATA = re.compile(
    rb"""<title>[^<]*+</title>|<title[ \t\r\n]*+/>"""
    rb"""|<meta(?:[ \t\r\n]++(?:name|content)=(?:"[^"<]*+"|'[^'<]*+'))*+"""
    rb"""[ \t\r\n]*+/>"""
)
HEAD_SPACE = re.compile(rb"[ \t\r\n]*+")
INVALID_XML_CHAR = re.compile(rb"[\x00-\x08\x0b\x0c\x0e-\x1f]|\xef\xbf[\xbe\xbf]")


def conventional_metadata(head: bytes) -> bool:
    offset = 0
    while True:
        space = HEAD_SPACE.match(head, offset)
        assert space is not None
        offset = space.end()
        if offset == len(head):
            return True
        element = HEAD_METADATA.match(head, offset)
        if element is None:
            return False
        offset = element.end()


def parse_layout(raw: bytes) -> ET.Element:
    try:
        return pdf_native.parse_xml(raw, MAX_OUTPUT)
    except ET.ParseError as error:
        if error.code != 4:
            raise
        start, end = raw.find(b"<head>"), raw.find(b"</head>")
        body = raw.find(b"<body>")
        if not (0 <= start < end < body) or any(
            raw.count(tag) != 1 for tag in (b"<head>", b"</head>", b"<body>")
        ):
            raise
        if HEAD_PREFIX.fullmatch(raw[:start]) is None or raw[end + len(b"</head>") : body].strip(
            b" \t\r\n"
        ):
            raise
        start += len(b"<head>")
        head = raw[start:end]
        if not conventional_metadata(head):
            raise
        # Avoid accumulating one replacement fragment per illegal byte.
        repaired = bytearray(head)
        changed = False
        for match in INVALID_XML_CHAR.finditer(head):
            repaired[match.start() : match.end()] = b" " * (match.end() - match.start())
            changed = True
        if not changed:
            raise
        # The strict parser reruns all original checks on the unchanged body.
        doc = pdf_native.parse_xml(raw[:start] + bytes(repaired) + raw[end:], MAX_OUTPUT)
        heads = doc.findall("{*}head")
        if len(heads) != 1 or any(
            node.tag.rsplit("}", 1)[-1] not in ("title", "meta") or len(node) for node in heads[0]
        ):
            raise
        return doc


def batch_layout(raw: bytes, first: int, last: int) -> list[list[list[pdf_native.Word]]]:
    doc = parse_layout(raw)
    bodies = doc.findall("{*}body")
    if (
        doc.tag.rsplit("}", 1)[-1] != "html"
        or len(bodies) != 1
        or len(bodies[0]) != 1
        or len(doc) != 1 + len(doc.findall("{*}head"))
        or len(doc) > 2
    ):
        raise ValueError("xml-layout")
    document = bodies[0].find("{*}doc")
    if document is None:
        raise ValueError("xml-layout")
    nodes = document.findall("{*}page")
    if (
        not 1 <= first <= last <= MAX_PAGES
        or len(nodes) != last - first + 1
        or len(document) != len(nodes)
        or len(doc.findall(".//{*}page")) != len(nodes)
        or len(nodes) > BATCH_PAGES
    ):
        raise ValueError("page-count")
    for container in (doc, bodies[0], document):
        require_layout_whitespace(container)
    return [page_layout(node, page) for page, node in enumerate(nodes, first)]


def require_layout_whitespace(node: ET.Element) -> None:
    if (node.text or "").strip(" \t\r\n") or any(
        (child.tail or "").strip(" \t\r\n") for child in node
    ):
        raise ValueError("xml-layout")


def children(node: ET.Element, tag: str) -> list[ET.Element]:
    matches = node.findall("{*}" + tag)
    if len(matches) != len(node):
        raise ValueError("xml-layout")
    require_layout_whitespace(node)
    return matches


def page_layout(node: ET.Element, page: int) -> list[list[pdf_native.Word]]:
    if node.get("number", str(page)) != str(page):
        raise ValueError("page-order")
    width, height = pdf_native.page_geometry(node)
    lines = []
    for flow in children(node, "flow"):
        for block in children(flow, "block"):
            for line in children(block, "line"):
                words = children(line, "word")
                if not words or any(len(word) for word in words):
                    raise ValueError("xml-layout")
                lines.append([pdf_native.geometry(word, width, height) for word in words])
    return lines


def batch_units(raw: bytes, first: int, last: int) -> tuple[dict[str, object], ...]:
    result = []
    for page, lines in enumerate(batch_layout(raw, first, last), first):
        for line, words in enumerate(lines, 1):
            if line > pdf_native.MAX_INPUT or len(words) > pdf_native.MAX_INPUT:
                raise ValueError("unit-limit")
            if any(
                any(ord(char) < 32 or char.isspace() or char == "\ufeff" for char in word.text)
                for word in words
            ):
                raise ValueError("word-text")
            result.append(pdf_native.line_unit(page, line, words))
    return tuple(result)


class NativeExecutionError(ValueError):
    """An execution failure cannot establish deterministic source coverage."""


def checked_tool(
    execute: pdf_native.Executor,
    path: Path,
    stamp: tuple[int, ...],
    cancelled: Callable[[], bool],
    name: str,
    args: list[str],
) -> bytes:
    check_cancelled(cancelled)
    require_identity(path, stamp)
    try:
        result = execute(name, args, path.parent)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        if isinstance(error, ValueError) and str(error) in {"tool-warning", "tool-output-limit"}:
            raise
        raise NativeExecutionError("native-execution-unavailable") from error
    if result[0] not in (0, 1, 3):
        raise NativeExecutionError("native-execution-unavailable")
    raw = pdf_native.positive(result)
    require_identity(path, stamp)
    check_cancelled(cancelled)
    if len(raw) > MAX_OUTPUT:
        raise ValueError("tool-output-limit")
    return raw


FAILURE_REASONS = {
    "cancelled",
    "source-limit",
    "revision-mismatch",
    "source-changed",
    "page-count",
    "page-order",
    "encrypted-or-unknown",
    "page-geometry",
    "word-geometry",
    "unit-limit",
    "excerpt-limit",
    "tool-output-limit",
}


def produce(
    source: BinaryIO,
    revision: str,
    scratch: Path,
    execute: pdf_native.Executor,
    cancelled: Callable[[], bool],
    *,
    certify_failures: bool = False,
) -> Generator[PdfBatch | PdfTerminal, None, None]:
    """Yield provisional ordered evidence and a single terminal after source verification.

    Only the trusted worker supplies the scratch, executor and cancellation coordinates.
    Caller must consume through terminal success before atomically publishing anything;
    failure, close, transport loss or missing terminal invalidates every batch.
    """
    try:
        if not re.fullmatch(r"[0-9a-f]{64}", revision):
            raise ValueError("revision-mismatch")
        with tempfile.TemporaryDirectory(prefix="okp-pdf-batch-", dir=scratch) as root:
            path = Path(root) / "source.pdf"
            stage(source, path, revision, cancelled)
            # Keep the original inode alive across subprocesses, even if its name
            # is replaced. A later name lookup cannot silently reuse that inode.
            with path.open("rb") as staged:
                stamp = identity(os.fstat(staged.fileno()))
                try:
                    terminal = yield from staged_batches(path, staged, revision, execute, cancelled)
                except (ValueError, KeyError, ET.ParseError) as error:
                    if not certify_failures or isinstance(error, NativeExecutionError):
                        raise
                    # Even a failed conversion must authenticate the staged bytes.
                    staged.seek(0)
                    if (
                        identity(os.fstat(staged.fileno())) != stamp
                        or hashlib.file_digest(staged, "sha256").hexdigest() != revision
                    ):
                        raise ValueError("source-changed") from error
                    require_identity(path, stamp)
                    reason = (
                        str(error) if str(error) in FAILURE_REASONS else "native-extraction-failed"
                    )
                    terminal = PdfTerminal(revision, "failed", reason)
        check_cancelled(cancelled)
    except (OSError, ValueError, KeyError, ET.ParseError, subprocess.TimeoutExpired) as error:
        if certify_failures and (
            not isinstance(error, ValueError) or str(error) not in FAILURE_REASONS
        ):
            raise
        reason = str(error) if str(error) in FAILURE_REASONS else "native-extraction-failed"
        terminal = PdfTerminal(revision, "failed", reason)
    yield terminal


def staged_batches(
    path: Path,
    staged: BufferedReader,
    revision: str,
    execute: pdf_native.Executor,
    cancelled: Callable[[], bool],
) -> Generator[PdfBatch, None, PdfTerminal]:
    stamp = identity(os.fstat(staged.fileno()))

    def tool(name: str, args: list[str]) -> bytes:
        return checked_tool(execute, path, stamp, cancelled, name, args)

    info = tool("pdfinfo", ["-enc", "UTF-8", str(path)])
    count = pdf_native.page_count(info, MAX_PAGES)
    if len(re.findall(rb"^Encrypted:", info, re.M)) != 1:
        raise ValueError("encrypted-or-unknown")
    total_units = total_bytes = 0
    for first in range(1, count + 1, BATCH_PAGES):
        last = min(first + BATCH_PAGES - 1, count)
        evidence = batch_units(
            tool(
                "pdftotext",
                [
                    "-f",
                    str(first),
                    "-l",
                    str(last),
                    "-enc",
                    "UTF-8",
                    "-bbox-layout",
                    str(path),
                    "-",
                ],
            ),
            first,
            last,
        )
        total_units += len(evidence)
        total_bytes += sum(len(str(unit["excerpt"]).encode("utf-8")) for unit in evidence)
        if total_units > MAX_UNITS:
            raise ValueError("unit-limit")
        if total_bytes > MAX_EXCERPT:
            raise ValueError("excerpt-limit")
        check_cancelled(cancelled)
        yield PdfBatch(revision, first, last, evidence)
        del evidence
    images = tool("pdfimages", ["-list", str(path)])
    actual = hashlib.file_digest(staged, "sha256").hexdigest()
    require_identity(path, stamp)
    if actual != revision:
        raise ValueError("source-changed")
    reason = (
        "native-text-only"
        if total_units
        else "image-without-native-text"
        if re.search(rb"^\s*\d+\s+\d+\s+image\s", images, re.M)
        else "no-native-text-unverified"
    )
    return PdfTerminal(revision, "partial", reason, count, total_units, total_bytes)
