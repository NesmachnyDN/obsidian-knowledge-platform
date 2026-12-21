"""Bounded serialization of provisional PDF producer events; no native peer entry point."""

import json
import re
import struct
from collections.abc import Iterable
from typing import BinaryIO

from worker import pdf_batched as pdf
from worker.pdf_native import MAX_INPUT

MAX_PAYLOAD = 16 * 1024**2
MAX_WIRE = 128 * 1024**2
MAX_FRAMES = 126


def require(condition: bool) -> None:
    if not condition:
        raise ValueError("invalid-pdf-wire")


def integer(value: object, lower: int, upper: int) -> bool:
    return type(value) is int and lower <= value <= upper


def unit_counts(event: pdf.PdfBatch) -> int:
    """The producer owns geometry; check canonical shape and bounded excerpt serialization."""
    previous = (0, 0)
    size = 0
    for unit in event.units:
        require(isinstance(unit, dict) and unit.keys() == {"id", "locator", "excerpt"})
        locator, excerpt = unit["locator"], unit["excerpt"]
        if not isinstance(locator, dict) or not isinstance(excerpt, str):
            raise ValueError("invalid-pdf-wire")
        require(locator.keys() == {"kind", "page", "line", "startWord", "endWord", "box"})
        page, line = locator["page"], locator["line"]
        require(integer(page, event.first_page, event.last_page))
        require(integer(line, 1, MAX_INPUT))
        require((page, line) > previous and unit["id"] == f"p{page}l{line}")
        previous = (page, line)
        require(locator["kind"] == "pdf-page" and integer(locator["startWord"], 0, 0))
        require(integer(locator["endWord"], 1, MAX_INPUT))
        box = locator["box"]
        require(isinstance(box, list) and len(box) == 4)
        require(all(type(v) in (float, int) and 0 <= v <= 2000 for v in box))
        require(box[0] < box[2] and box[1] < box[3])
        require(0 < len(excerpt) <= pdf.MAX_OUTPUT)
        words = excerpt.split(" ")
        require(len(words) == locator["endWord"] and all(words))
        require(not any(c.isspace() or ord(c) < 32 or c == "\ufeff" for w in words for c in w))
        length = len(excerpt.encode("utf-8"))
        require(length <= pdf.MAX_OUTPUT)
        size += length
        require(size <= pdf.MAX_EXCERPT)
    return size


def payload(message: dict[str, object]) -> bytearray:
    data = bytearray()
    for part in json.JSONEncoder(
        ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).iterencode(message):
        encoded = part.encode("utf-8")
        require(len(data) + len(encoded) <= MAX_PAYLOAD)
        data.extend(encoded)
    return data


class WireWriter:
    def __init__(self, sink: BinaryIO, revision: str):
        require(bool(re.fullmatch(r"[0-9a-f]{64}", revision)))
        self.sink = sink
        self.pages = self.units = self.excerpt_bytes = self.frames = self.wire = 0

    def write(self, event: pdf.PdfBatch | pdf.PdfTerminal, kind: str) -> None:
        fields = vars(event)
        expected = (
            {"revision", "profile", "first_page", "last_page", "units"}
            if kind == "batch"
            else {"revision", "profile", "outcome", "reason", "pages", "units", "excerpt_bytes"}
        )
        require(fields.keys() == expected)
        data = payload({"kind": kind, **fields})
        self.frames += 1
        self.wire += 4 + len(data)
        require(self.frames <= MAX_FRAMES and self.wire <= MAX_WIRE)
        if self.sink.write(struct.pack(">I", len(data))) != 4 or self.sink.write(data) != len(data):
            raise OSError("short-pdf-wire-write")

    def batch(self, event: pdf.PdfBatch) -> None:
        require(self.frames < MAX_FRAMES - 1)
        require(integer(event.first_page, self.pages + 1, self.pages + 1))
        require(
            integer(
                event.last_page,
                event.first_page,
                min(event.first_page + pdf.BATCH_PAGES - 1, pdf.MAX_PAGES),
            )
        )
        require(isinstance(event.units, tuple))
        self.units += len(event.units)
        require(self.units <= pdf.MAX_UNITS)
        self.excerpt_bytes += unit_counts(event)
        require(self.excerpt_bytes <= pdf.MAX_EXCERPT)
        self.pages = event.last_page
        self.write(event, "batch")

    def terminal(self, event: pdf.PdfTerminal) -> None:
        counts = (event.pages, event.units, event.excerpt_bytes)
        require(all(type(count) is int for count in counts))
        if event.outcome == "failed":
            require(
                counts == (0, 0, 0)
                and event.reason in pdf.FAILURE_REASONS | {"native-extraction-failed"}
            )
        else:
            require(event.outcome == "partial" and self.pages > 0)
            require(counts == (self.pages, self.units, self.excerpt_bytes))
            reasons = (
                {"native-text-only"}
                if self.units
                else {"image-without-native-text", "no-native-text-unverified"}
            )
            require(event.reason in reasons)
        self.write(event, "terminal")
        self.sink.flush()


def write_events(
    events: Iterable[pdf.PdfBatch | pdf.PdfTerminal], revision: str, sink: BinaryIO
) -> None:
    """Write one bounded frame at a time; propagate failures to the outer process."""
    writer = WireWriter(sink, revision)
    terminal = None
    for event in events:
        require(terminal is None and type(event) in (pdf.PdfBatch, pdf.PdfTerminal))
        require(event.revision == revision and event.profile == pdf.PROFILE)
        if isinstance(event, pdf.PdfBatch):
            writer.batch(event)
        else:
            terminal = event
    if terminal is None:
        raise ValueError("missing-pdf-terminal")
    writer.terminal(terminal)
