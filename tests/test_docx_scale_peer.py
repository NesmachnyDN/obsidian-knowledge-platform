"""Fixed dispatch and transport boundaries; actual producer, mocked sandbox inventory."""

import hashlib
import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from tests.docx_scale_fixtures import fixture
from tests.p1b_docx_fixtures import archive, paragraph, parts
from worker import docx_scale_peer, native_peer
from worker.docx_scale import extract_scale


class DocxScalePeerTest(unittest.TestCase):
    def test_fixed_dispatch_and_invalid_arguments(self) -> None:
        revision = "a" * 64
        source, sink = io.BytesIO(b"raw"), io.BytesIO()
        with (
            patch("worker.native_peer.sys.argv", ["peer", "docx-scale-v2", revision, "3"]),
            patch("worker.native_peer.sandbox") as sandbox,
            patch("worker.native_peer.prepare") as prepare,
            patch("worker.docx_scale_peer.scale_reply", return_value=b"reply") as reply,
            patch("worker.native_peer.sys.stdin", SimpleNamespace(buffer=source)),
            patch("worker.native_peer.sys.stdout", SimpleNamespace(buffer=sink)),
        ):
            native_peer.main()
            sandbox.assert_called_once_with()
            prepare.assert_called_once_with("docx-scale-v2")
            reply.assert_called_once_with(source, revision, 3)
            self.assertEqual(sink.getvalue(), b"reply")
            sandbox.side_effect = ValueError("native-isolation")
            reply.reset_mock()
            with self.assertRaisesRegex(ValueError, "native-isolation"):
                native_peer.main()
            reply.assert_not_called()
        for args in (
            [],
            [revision],
            [revision.upper(), "3"],
            [revision + "\n", "3"],
            [revision, "0"],
            [revision, "03"],
            [revision, "33554433"],
            [revision, "3", "extra"],
        ):
            with (
                patch("worker.native_peer.sys.argv", ["peer", "docx-scale-v2", *args]),
                patch("worker.native_peer.sandbox") as sandbox,
                self.assertRaises(ValueError),
            ):
                native_peer.main()
            sandbox.assert_not_called()

    def test_exact_input_and_bounded_read_before_producer(self) -> None:
        raw = b"raw"
        revision = hashlib.sha256(raw).hexdigest()
        for actual, expected, digest, code in (
            (raw, 4, revision, 20),
            (raw, 33554432, revision, 20),
            (raw, 2, revision, 21),
            (raw, 3, "a" * 64, 22),
            (raw, 33554433, revision, 21),
            (raw, 0, revision, 21),
        ):
            source = io.BytesIO(actual)
            with (
                patch.object(source, "read", wraps=source.read) as read,
                patch("worker.docx_scale_peer.extract_scale") as extract,
                patch("worker.docx_scale_peer.native_inventory") as inventory,
                self.assertRaises(SystemExit) as failure,
            ):
                docx_scale_peer.scale_reply(source, digest, expected)
            self.assertEqual(failure.exception.code, code)
            if 0 < expected <= 33554432:
                read.assert_called_once_with(expected + 1)
            else:
                read.assert_not_called()
            extract.assert_not_called()
            inventory.assert_not_called()

    def test_complete_partial_failed_parity_and_output_refusal(self) -> None:
        cases = (
            (archive(parts(paragraph("RU/EN текст 😀"))), "complete"),
            (fixture("small"), "partial"),
            (b"damaged", "failed"),
        )
        for raw, outcome in cases:
            revision = hashlib.sha256(raw).hexdigest()
            with patch("worker.docx_scale_peer.native_inventory") as inventory:
                frame = docx_scale_peer.scale_reply(io.BytesIO(raw), revision, len(raw))
                self.assertEqual(inventory.call_count, 2)
            result = json.loads(frame)
            self.assertEqual(result, extract_scale(raw))
            self.assertEqual(result["outcome"], outcome)
            with (
                patch("worker.docx_scale_peer.MAX_REPLY", len(frame)),
                patch("worker.docx_scale_peer.native_inventory"),
            ):
                self.assertEqual(
                    docx_scale_peer.scale_reply(io.BytesIO(raw), revision, len(raw)), frame
                )
            with (
                patch("worker.docx_scale_peer.MAX_REPLY", len(frame) - 1),
                patch("worker.docx_scale_peer.native_inventory"),
                self.assertRaises(SystemExit) as failure,
            ):
                docx_scale_peer.scale_reply(io.BytesIO(raw), revision, len(raw))
            self.assertEqual(failure.exception.code, 23)

    def test_inventory_mismatch_cannot_certify_any_reply(self) -> None:
        raw = fixture("small")
        revision = hashlib.sha256(raw).hexdigest()
        for effects in (
            [ValueError("native-runtime-mismatch")],
            [None, ValueError("unqualified-native-closure")],
        ):
            with (
                patch("worker.docx_scale_peer.native_inventory", side_effect=effects),
                self.assertRaises(ValueError),
            ):
                docx_scale_peer.scale_reply(io.BytesIO(raw), revision, len(raw))
