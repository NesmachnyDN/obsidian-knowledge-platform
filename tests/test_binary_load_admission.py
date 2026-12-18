"""Exercise the fixed authority without activating any native extraction."""

import json
import subprocess
import sys
import unittest
from time import perf_counter_ns
from unittest.mock import Mock, patch

from tests.binary_load_native_peer import admit, encode_reply, extract_timed
from tests.p1b_binary_load_fixtures import docx_document, pdf_document


class BinaryLoadAdmissionTests(unittest.TestCase):
    def test_exact_bytes_and_format_only(self) -> None:
        for kind, generate in (("pdf", pdf_document), ("docx", docx_document)):
            for index in range(5):
                raw = generate(index)
                admit(raw, kind)
                for bad, bad_kind in (
                    (raw + b"X", kind),
                    (raw, "other"),
                    (raw, "docx" if kind == "pdf" else "pdf"),
                    (generate(5), kind),
                    (b"", kind),
                    (b"x" * 65537, kind),
                ):
                    with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                        admit(bad, bad_kind)

    def test_authority_cannot_be_substituted(self) -> None:
        with (
            patch("tests.binary_load_native_peer.AUTHORITY") as authority,
            self.assertRaisesRegex(ValueError, "invalid-authority"),
        ):
            authority.read_bytes.return_value = b"{}"
            admit(pdf_document(0), "pdf")

    def test_scaled_authority_is_distinct_and_exact(self) -> None:
        for kind, generate in (("pdf", pdf_document), ("docx", docx_document)):
            for index in range(50):
                raw = generate(index)
                admit(raw, kind, 1000)
                with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                    admit(raw + b"X", kind, 1000)
                if index >= 5:
                    with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                        admit(raw, kind)
            for size in (1000, 101):
                with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                    admit(generate(50), kind, size)

    def test_scaled_authority_cannot_be_substituted(self) -> None:
        with (
            patch("tests.binary_load_native_peer.LARGE_AUTHORITY") as authority,
            self.assertRaisesRegex(ValueError, "invalid-authority"),
        ):
            authority.read_bytes.return_value = b"{}"
            admit(pdf_document(0), "pdf", 1000)

    def test_10000_authority_admits_only_frozen_scope(self) -> None:
        for kind, generate in (("pdf", pdf_document), ("docx", docx_document)):
            for index in range(500):
                raw = generate(index)
                admit(raw, kind, 10000)
                if index >= 50:
                    with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                        admit(raw, kind, 1000)
            for raw, bad_kind in (
                (generate(500), kind),
                (generate(499) + b"X", kind),
                (generate(499), "docx" if kind == "pdf" else "pdf"),
                (b"", kind),
                (b"x" * 65537, kind),
            ):
                with self.assertRaisesRegex(ValueError, "fixture-not-admitted"):
                    admit(raw, bad_kind, 10000)

    def test_10000_authority_cannot_be_substituted(self) -> None:
        with (
            patch("tests.binary_load_native_peer.SCALE_AUTHORITY") as authority,
            self.assertRaisesRegex(ValueError, "invalid-authority"),
        ):
            authority.read_bytes.return_value = b"{}"
            admit(pdf_document(0), "pdf", 10000)

    def test_timing_envelope_preserves_result_and_legacy_shape(self) -> None:
        result: dict[str, object] = {"outcome": "partial", "units": ["тест"]}
        for size in (100, 1000):
            self.assertEqual(
                json.loads(encode_reply(result, size, perf_counter_ns(), 0, 0, 0)), result
            )
        reply = json.loads(encode_reply(result, 10000, perf_counter_ns(), 0, 0, 0))
        self.assertEqual(reply["result"], result)
        self.assertEqual(
            set(reply["timing"]),
            {
                "admissionUs",
                "nativeUs",
                "inventoryUs",
                "peerCpuUs",
                "waitedChildCpuUs",
                "mainWallUs",
            },
        )
        self.assertTrue(all(type(v) is int and v >= 0 for v in reply["timing"].values()))
        with self.assertRaises(AssertionError):
            encode_reply({"x": "x" * (1024 * 1024)}, 10000, perf_counter_ns(), 0, 0, 0)
        near_limit: dict[str, object] = {"x": "x" * (1024 * 1024 - 20)}
        self.assertLessEqual(
            len(encode_reply(near_limit, 1000, perf_counter_ns(), 0, 0, 0)), 1024 * 1024
        )
        with self.assertRaises(AssertionError):
            encode_reply(near_limit, 10000, perf_counter_ns(), 0, 0, 0)

    def test_pdf_peer_does_not_load_docx_adapter_or_oracle(self) -> None:
        code = """
import sys
from tests.binary_load_native_peer import extract_timed, pdf_native
pdf_native.extract = lambda raw, scratch, execute: {"outcome": "partial"}
assert extract_timed("pdf", b"fixture")[0] == {"outcome": "partial"}
assert "worker.docx_native" not in sys.modules
assert "worker.docx_package" not in sys.modules
assert "tests.check_p1b_docx" not in sys.modules
"""
        subprocess.run(
            [sys.executable, "-B", "-s", "-E", "-c", code],
            check=True,
            timeout=10,
            capture_output=True,
        )

    def test_invalid_format_does_not_extract(self) -> None:
        with (
            patch("tests.binary_load_native_peer.pdf_native.extract") as pdf,
            patch("worker.docx_native.extract") as docx,
            self.assertRaisesRegex(ValueError, "fixture-not-admitted"),
        ):
            extract_timed("unknown", b"fixture")
        pdf.assert_not_called()
        docx.assert_not_called()

    def test_timing_preserves_native_inventory_order(self) -> None:
        for kind in ("pdf", "docx"):
            with (
                patch("tests.binary_load_native_peer.pdf_native.extract") as pdf,
                patch("worker.docx_native.extract") as docx,
                patch("tests.check_p1b_docx.native_inventory") as inventory,
            ):
                observed = Mock()
                for name, mock in (("pdf", pdf), ("docx", docx), ("inventory", inventory)):
                    observed.attach_mock(mock, name)
                pdf.return_value = docx.return_value = {"ok": True}
                result, native, checks = extract_timed(kind, b"fixture")
                events = [call[0] for call in observed.mock_calls]
                self.assertEqual(result, {"ok": True})
                self.assertGreaterEqual(native, 0)
                self.assertGreaterEqual(checks, 0)
                if kind == "pdf":
                    self.assertEqual(checks, 0)
                    self.assertEqual(events, ["pdf"])
                else:
                    self.assertEqual(events, ["inventory", "docx", "inventory"])

    def test_inventory_timing_exact_clock_and_fail_closed(self) -> None:
        with (
            patch(
                "tests.binary_load_native_peer.perf_counter_ns",
                side_effect=[0, 1000, 2000, 5000, 6000, 8000],
            ),
            patch(
                "worker.docx_native.extract",
                return_value={"outcome": "complete"},
            ),
            patch("tests.check_p1b_docx.native_inventory"),
        ):
            self.assertEqual(extract_timed("docx", b"fixture"), ({"outcome": "complete"}, 3, 3))
        for fail_after in (False, True):
            with (
                patch(
                    "worker.docx_native.extract",
                    return_value={"outcome": "complete"},
                ) as extract,
                patch(
                    "tests.check_p1b_docx.native_inventory",
                    side_effect=[None, ValueError("unqualified-native-closure")]
                    if fail_after
                    else ValueError("unqualified-native-closure"),
                ),
            ):
                with self.assertRaisesRegex(ValueError, "unqualified-native-closure"):
                    extract_timed("docx", b"fixture")
                self.assertEqual(extract.call_count, int(fail_after))
