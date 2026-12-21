"""Wire regression with the real producer and controlled native tool responses."""

import hashlib
import io
import json
import struct
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest.mock import patch

from tests.test_pdf_batched import Peer, layout
from worker import pdf_batched as pdf
from worker import pdf_batched_wire as wire

REVISION = hashlib.sha256(b"synthetic snapshot").hexdigest()


def frames(raw: bytes) -> list[dict[str, Any]]:
    stream = io.BytesIO(raw)
    result = []
    while prefix := stream.read(4):
        size = struct.unpack(">I", prefix)[0]
        payload = stream.read(size)
        assert len(payload) == size
        result.append(json.loads(payload.decode("utf-8")))
    return result


def batch(page: int, excerpt: str = "é") -> pdf.PdfBatch:
    return pdf.PdfBatch(
        REVISION,
        page,
        page,
        (
            dict(
                id=f"p{page}l1",
                locator=dict(
                    kind="pdf-page", page=page, line=1, startWord=0, endWord=1, box=[1, 2, 3, 4]
                ),
                excerpt=excerpt,
            ),
        ),
    )


class WireTests(unittest.TestCase):
    def test_producer_serialization(self) -> None:
        for count in (8, 9, 1000):
            with self.subTest(count=count), tempfile.TemporaryDirectory() as root:
                sink = io.BytesIO()
                events = pdf.produce(
                    io.BytesIO(b"synthetic snapshot"),
                    REVISION,
                    Path(root),
                    Peer(count),
                    lambda: False,
                )
                wire.write_events(events, REVISION, sink)
                decoded = frames(sink.getvalue())
                self.assertEqual(len(decoded), (count + 7) // 8 + 1)
                self.assertEqual(decoded[-2]["units"][-1]["id"], f"p{count}l1")
                self.assertEqual(decoded[0]["units"][0]["locator"]["box"], [50, 93, 110, 105])
                self.assertEqual(
                    decoded[-1],
                    dict(
                        kind="terminal",
                        revision=REVISION,
                        profile=pdf.PROFILE,
                        outcome="partial",
                        reason="native-text-only",
                        pages=count,
                        units=count,
                        excerpt_bytes=count * 9,
                    ),
                )

    def test_producer_failure_after_provisional(self) -> None:
        peer = Peer(9)
        peer.xml = lambda first, last: layout(first, last) if first == 1 else b"broken"
        with tempfile.TemporaryDirectory() as root:
            sink = io.BytesIO()
            wire.write_events(
                pdf.produce(
                    io.BytesIO(b"synthetic snapshot"), REVISION, Path(root), peer, lambda: False
                ),
                REVISION,
                sink,
            )
        decoded = frames(sink.getvalue())
        self.assertEqual([event["kind"] for event in decoded], ["batch", "terminal"])
        self.assertEqual(decoded[-1]["outcome"], "failed")
        self.assertEqual(decoded[-1]["units"], 0)

    def test_invalid_after_batch_never_writes_terminal(self) -> None:
        first = batch(1)
        terminal = pdf.PdfTerminal(REVISION, "partial", "native-text-only", 1, 1, 2)
        for tail in (
            [],
            [batch(3)],
            [replace(batch(2), revision="0" * 64)],
            [replace(batch(2), profile="other")],
            [batch(2, "bad  word")],
            [replace(terminal, excerpt_bytes=1)],
            [terminal, terminal],
            [terminal, batch(2)],
        ):
            with self.subTest(tail=tail):
                sink = io.BytesIO()
                with self.assertRaises(ValueError):
                    wire.write_events([first, *tail], REVISION, sink)
                self.assertEqual([event["kind"] for event in frames(sink.getvalue())], ["batch"])

    def test_cumulative_and_serialized_caps(self) -> None:
        first, second = batch(1), batch(2)
        terminal = pdf.PdfTerminal(REVISION, "partial", "native-text-only", 2, 2, 4)
        reference = io.BytesIO()
        wire.write_events([first, second, terminal], REVISION, reference)
        self.assertEqual(frames(reference.getvalue())[-1]["excerpt_bytes"], 4)
        first_size = struct.unpack(">I", reference.getvalue()[:4])[0]
        for module, name, cap in (
            (pdf, "MAX_UNITS", 1),
            (pdf, "MAX_EXCERPT", 3),
            (wire, "MAX_WIRE", first_size + 4),
            (wire, "MAX_FRAMES", 2),
        ):
            with self.subTest(cap=name), patch.object(module, name, cap):
                sink = io.BytesIO()
                with self.assertRaises(ValueError):
                    wire.write_events([first, second, terminal], REVISION, sink)
                self.assertEqual(len(frames(sink.getvalue())), 1)
        for module, name, cap in ((pdf, "MAX_OUTPUT", 1), (wire, "MAX_PAYLOAD", first_size - 1)):
            with self.subTest(cap=name), patch.object(module, name, cap):
                sink = io.BytesIO()
                with self.assertRaises(ValueError):
                    wire.write_events([first, second, terminal], REVISION, sink)
                self.assertEqual(sink.getvalue(), b"")

    def test_empty_batch_and_short_write(self) -> None:
        empty = pdf.PdfBatch(REVISION, 1, 1, ())
        terminal = pdf.PdfTerminal(REVISION, "partial", "no-native-text-unverified", 1)
        sink = io.BytesIO()
        wire.write_events([empty, terminal], REVISION, sink)
        self.assertEqual(frames(sink.getvalue())[0]["units"], [])
        with patch.object(sink, "write", return_value=0), self.assertRaises(OSError):
            wire.write_events([empty, terminal], REVISION, sink)
