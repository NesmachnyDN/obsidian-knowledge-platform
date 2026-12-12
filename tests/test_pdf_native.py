"""Pure adapter tests; no native program invoked by ordinary quality CI."""

import hashlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.test_p1b_pdf import XML
from worker.pdf_native import MAX_INPUT, MAX_OUTPUT, PROFILE, extract, pages, run_tool


class NativeAdapterTests(unittest.TestCase):
    def execute_case(
        self, info: tuple[int, bytes], layout: bytes, images: bytes = b""
    ) -> dict[str, object]:
        calls: list[str] = []
        raw = b"synthetic immutable snapshot"

        def execute(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
            calls.append(name)
            self.assertEqual((scratch / "source.pdf").read_bytes(), raw)
            self.assertIn(str(scratch / "source.pdf"), args)
            return {"pdfinfo": info, "pdftotext": (0, layout), "pdfimages": (0, images)}[name]

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            result = extract(raw, root, execute)
            self.assertEqual(list(root.iterdir()), [])
        self.assertEqual(result["revision"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result["profile"], PROFILE)
        self.assertEqual(result["properties"], [])
        if result["outcome"] == "partial":
            self.assertEqual(calls, ["pdfinfo", "pdftotext", "pdfimages"])
        else:
            self.assertIn(
                calls,
                [["pdfinfo"], ["pdfinfo", "pdftotext"], ["pdfinfo", "pdftotext", "pdfimages"]],
            )
        if info[0]:
            self.assertEqual(calls, ["pdfinfo"])
        return result

    def test_native_units_and_geometry(self) -> None:
        result = self.execute_case((0, b"Pages: 1\nEncrypted: no\n"), XML)
        self.assertEqual(result["outcome"], "partial")
        self.assertEqual(result["reason"], "native-text-only")
        self.assertEqual(
            result["units"],
            [
                {
                    "id": "p1l1",
                    "locator": {
                        "kind": "pdf-page",
                        "page": 1,
                        "line": 1,
                        "startWord": 0,
                        "endWord": 2,
                        "box": [10, 20, 44, 30],
                    },
                    "excerpt": "Exact anchor",
                },
                {
                    "id": "p1l2",
                    "locator": {
                        "kind": "pdf-page",
                        "page": 1,
                        "line": 2,
                        "startWord": 0,
                        "endWord": 1,
                        "box": [10, 40, 25, 50],
                    },
                    "excerpt": "Other",
                },
            ],
        )

    def test_no_text_does_not_infer_blank(self) -> None:
        blank = b'<html><body><doc><page width="595" height="842"/></doc></body></html>'
        for images, reason in [
            (b"", "no-native-text-unverified"),
            (b" 1 0 image 10 10", "image-without-native-text"),
        ]:
            result = self.execute_case((0, b"Pages: 1\nEncrypted: no\n"), blank, images)
            self.assertEqual(
                (result["outcome"], result["reason"], result["units"]), ("partial", reason, [])
            )

    def test_failures_never_publish_units(self) -> None:
        valid = (0, b"Pages: 1\nEncrypted: no\n")
        for info, layout in [
            ((1, b"misleading stdout"), XML),
            ((0, b"Pages: 3\nEncrypted: no\n"), XML),
            ((0, b"Pages: 1\nEncrypted: yes\n"), XML),
            (valid, b"bad xml"),
            (valid, XML.replace(b'xMax="44"', b'xMax="9999"')),
            (
                valid,
                XML.replace(
                    b"</page>",
                    b'<line><word xMin="1" yMin="1" xMax="2" yMax="2">x</word></line>' * 129
                    + b"</page>",
                ),
            ),
        ]:
            result = self.execute_case(info, layout)
            self.assertEqual((result["outcome"], result["units"]), ("failed", []))

    def test_input_limit_timeout_and_change(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def timeout(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
                raise subprocess.TimeoutExpired(name, 5)

            def no_read(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
                self.fail("over-limit input must not invoke executor")

            self.assertEqual(
                extract(b"x" * (MAX_INPUT + 1), root, no_read)["reason"], "source-limit"
            )
            self.assertEqual(extract(b"x", root, timeout)["outcome"], "failed")
            self.assertEqual(list(root.iterdir()), [])

            def change(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
                if name == "pdfimages":
                    (scratch / "source.pdf").write_bytes(b"changed")
                return {
                    "pdfinfo": (0, b"Pages: 1\nEncrypted: no\n"),
                    "pdftotext": (0, XML),
                    "pdfimages": (0, b""),
                }[name]

            self.assertEqual(extract(b"x", root, change)["units"], [])
            self.assertEqual(list(root.iterdir()), [])

    def test_utf16_and_internal_entities_rejected(self) -> None:
        for raw in [XML.decode().encode("utf-16"), b'<!DOCTYPE html [<!ENTITY x "x">]>' + XML]:
            with self.assertRaises((UnicodeError, ValueError)):
                pages(raw, 1)

    def test_native_tool_bounded_output_and_nonzero_refusal(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaisesRegex(ValueError, "tool-not-admitted"):
                run_tool("not-admitted", [], root)

            def fake_run(*args: object, **kwargs: object) -> subprocess.CompletedProcess[bytes]:
                from typing import BinaryIO, cast

                self.assertEqual(args[0], ["/usr/bin/pdfinfo", "fixture"])
                self.assertEqual(kwargs["timeout"], 5)
                cast(BinaryIO, kwargs["stdout"]).write(b"output")
                return subprocess.CompletedProcess([], 0)

            with patch("worker.pdf_native.subprocess.run", side_effect=fake_run):
                self.assertEqual(run_tool("pdfinfo", ["fixture"], root), (0, b"output"))

            def output_case(data: bytes, diagnostic: bytes, code: int) -> tuple[int, bytes]:
                def invoke(*args: object, **kwargs: object) -> subprocess.CompletedProcess[bytes]:
                    from typing import BinaryIO, cast

                    cast(BinaryIO, kwargs["stdout"]).write(data)
                    cast(BinaryIO, kwargs["stderr"]).write(diagnostic)
                    return subprocess.CompletedProcess([], code)

                with patch("worker.pdf_native.subprocess.run", side_effect=invoke):
                    return run_tool("pdfinfo", [], root)

            self.assertEqual(output_case(b"misleading", b"failure", 1), (1, b""))
            with self.assertRaisesRegex(ValueError, "tool-warning"):
                output_case(b"output", b"warning", 0)
            with self.assertRaisesRegex(ValueError, "tool-output-limit"):
                output_case(b"x" * (MAX_OUTPUT + 1), b"", 0)
