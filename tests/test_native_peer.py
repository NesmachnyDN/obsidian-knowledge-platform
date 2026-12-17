"""Test the product peer without invoking a native parser or changing limits."""

import json
import unittest
from unittest.mock import patch

from worker import native_peer


class NativePeerTest(unittest.TestCase):
    def test_bounds_and_format_before_conversion(self) -> None:
        for kind, raw in (("bad", b"x"), ("pdf", b""), ("docx", b"x" * 65537)):
            with self.assertRaisesRegex(ValueError, "native-input"):
                native_peer.convert(kind, raw)

    def test_fixed_adapters_and_json_reply(self) -> None:
        with patch(
            "worker.native_peer.pdf_native.extract", return_value={"revision": "pdf"}
        ) as pdf:
            self.assertEqual(json.loads(native_peer.convert("pdf", b"x")), {"revision": "pdf"})
            self.assertEqual(pdf.call_count, 1)
        with (
            patch(
                "worker.native_peer.docx_native.extract", return_value={"revision": "docx"}
            ) as docx,
            patch("worker.native_peer.native_inventory") as inventory,
        ):
            self.assertEqual(json.loads(native_peer.convert("docx", b"x")), {"revision": "docx"})
            self.assertEqual(docx.call_count, 1)
            self.assertEqual(inventory.call_count, 2)

    def test_reply_bound_and_no_unqualified_host(self) -> None:
        with (
            patch("worker.native_peer.pdf_native.extract", return_value={"text": "x" * 1048576}),
            self.assertRaisesRegex(ValueError, "native-output"),
        ):
            native_peer.convert("pdf", b"x")
        with (
            patch("worker.native_peer.os.getuid", return_value=0),
            self.assertRaisesRegex(ValueError, "native-uid"),
        ):
            native_peer.sandbox()
