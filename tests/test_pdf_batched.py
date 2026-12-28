"""Bounded product producer tests using controlled Poppler responses."""

import hashlib
import io
import resource
import subprocess
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest.mock import patch

from tests.pdf_scale_fixtures import document, marker
from worker import pdf_batched as pdf
from worker.pdf_native import Executor

WORD = b'<word xMin="50" yMin="93" xMax="110" yMax="105">marker</word>'


def layout(first: int, last: int, word: bytes = WORD) -> bytes:
    pages = []
    for page in range(first, last + 1):
        lines = word.replace(b"marker", marker(page, 1000).encode().split()[0])
        pages.append(
            f'<page width="595" height="842" number="{page}">'.encode()
            + b"<flow><block><line>"
            + lines
            + b"</line></block></flow></page>"
        )
    return b"<html><body><doc>" + b"".join(pages) + b"</doc></body></html>"


class Peer:
    def __init__(self, count: int):
        self.count = count
        self.ranges: list[tuple[int, int]] = []
        self.calls: list[str] = []
        self.change: Callable[[Path], None] = lambda _: None
        self.info = f"Pages: {count}\nEncrypted: no\n".encode()
        self.xml: Callable[[int, int], bytes] = layout
        self.images = b""

    def __call__(self, name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
        self.calls.append(name)
        path = scratch / "source.pdf"
        assert str(path) in args and path.is_file() and not path.stat().st_mode & 0o222
        if name == "pdfinfo":
            return 0, self.info
        if name == "pdfimages":
            self.change(path)
            return 0, self.images
        first, last = int(args[1]), int(args[3])
        self.ranges.append((first, last))
        return 0, self.xml(first, last)


class BatchedFixture(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.raw = b"synthetic snapshot"
        self.revision = hashlib.sha256(self.raw).hexdigest()

    def events(
        self, peer: Executor, cancelled: Callable[[], bool] = lambda: False
    ) -> list[pdf.PdfBatch | pdf.PdfTerminal]:
        events = list(pdf.produce(io.BytesIO(self.raw), self.revision, self.root, peer, cancelled))
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertIsInstance(events[-1], pdf.PdfTerminal)
        return events

    def assert_failure(self, events: list[pdf.PdfBatch | pdf.PdfTerminal], reason: str) -> None:
        self.assertEqual(events[-1], pdf.PdfTerminal(self.revision, "failed", reason))
        self.assertTrue(all(isinstance(event, pdf.PdfBatch) for event in events[:-1]))


class BatchedTests(BatchedFixture):
    def test_ranges_absolute_locators_and_terminal(self) -> None:
        for count in (1, 8, 9, 30, 300, 1000):
            with self.subTest(count=count):
                peer = Peer(count)
                events = self.events(peer)
                expected = [(first, min(first + 7, count)) for first in range(1, count + 1, 8)]
                self.assertEqual(peer.ranges, expected)
                self.assertEqual(
                    peer.calls, ["pdfinfo"] + ["pdftotext"] * len(expected) + ["pdfimages"]
                )
                page = 0
                for event in events[:-1]:
                    assert isinstance(event, pdf.PdfBatch)
                    self.assertEqual(event.revision, self.revision)
                    self.assertEqual(event.profile, pdf.PROFILE)
                    self.assertEqual(event.first_page, page + 1)
                    for unit in event.units:
                        page += 1
                        self.assertEqual(
                            unit,
                            {
                                "id": f"p{page}l1",
                                "locator": {
                                    "kind": "pdf-page",
                                    "page": page,
                                    "line": 1,
                                    "startWord": 0,
                                    "endWord": 1,
                                    "box": [50, 93, 110, 105],
                                },
                                "excerpt": f"PAGE-{page:04d}",
                            },
                        )
                    self.assertEqual(event.last_page, page)
                self.assertEqual(page, count)
                self.assertEqual(
                    events[-1],
                    pdf.PdfTerminal(
                        self.revision, "partial", "native-text-only", count, count, 9 * count
                    ),
                )

    def test_blank_image_only_and_no_explicit_native_page_number(self) -> None:
        peer = Peer(1)
        peer.xml = (
            lambda first,
            last: b'<html><body><doc><page width="595" height="842"/></doc></body></html>'
        )
        for images, reason in (
            (b"", "no-native-text-unverified"),
            (b" 1 0 image 20 20", "image-without-native-text"),
        ):
            peer.images = images
            events = self.events(peer)
            self.assertEqual(events[0], pdf.PdfBatch(self.revision, 1, 1, ()))
            self.assertEqual(events[-1], pdf.PdfTerminal(self.revision, "partial", reason, 1, 0, 0))
        peer.xml = lambda first, last: layout(first, last).replace(b' number="1"', b"")
        self.assertEqual(
            self.events(peer)[-1],
            pdf.PdfTerminal(self.revision, "partial", "native-text-only", 1, 1, 9),
        )

    def test_utf8_technical_words_and_excerpt_bytes(self) -> None:
        peer = Peer(1)
        first_word = WORD.replace(b"marker", "РУ-42".encode())
        second_word = '<word xMin="115" yMin="93" xMax="150" yMax="105">ТОКЕН</word>'.encode()
        peer.xml = lambda first, last: layout(first, last, first_word + second_word)
        events = self.events(peer)
        self.assertEqual(
            events[0],
            pdf.PdfBatch(
                self.revision,
                1,
                1,
                (
                    {
                        "id": "p1l1",
                        "locator": {
                            "kind": "pdf-page",
                            "page": 1,
                            "line": 1,
                            "startWord": 0,
                            "endWord": 2,
                            "box": [50, 93, 150, 105],
                        },
                        "excerpt": "РУ-42 ТОКЕН",
                    },
                ),
            ),
        )
        self.assertEqual(
            events[-1], pdf.PdfTerminal(self.revision, "partial", "native-text-only", 1, 1, 18)
        )

    def test_page_preflight_and_source_controls(self) -> None:
        for count, info, reason in (
            (1001, None, "page-count"),
            (0, None, "page-count"),
            (1, b"Pages: 1\nEncrypted: yes\n", "encrypted-or-unknown"),
            (1, b"Pages: 1\nEncrypted: no\nEncrypted: yes\n", "encrypted-or-unknown"),
            (1, b"not PDF", "page-count"),
        ):
            peer = Peer(count)
            if info is not None:
                peer.info = info
            self.assert_failure(self.events(peer), reason)
            self.assertEqual(peer.calls, ["pdfinfo"])
        peer = Peer(1)
        with tempfile.TemporaryFile() as large:
            large.truncate(pdf.MAX_SOURCE + 1)
            self.assert_failure(
                list(pdf.produce(large, self.revision, self.root, peer, lambda: False)),
                "source-limit",
            )
        self.assert_failure(
            list(pdf.produce(io.BytesIO(), self.revision, self.root, peer, lambda: False)),
            "source-limit",
        )
        revision = "0" * 64
        result = list(pdf.produce(io.BytesIO(self.raw), revision, self.root, peer, lambda: False))
        self.assertEqual(result, [pdf.PdfTerminal(revision, "failed", "revision-mismatch")])
        self.assertEqual(peer.calls, [])

    def test_invalid_layout_refuses_entire_batch(self) -> None:
        base = layout(1, 1)
        for raw, reason in (
            (b"invalid XML", "native-extraction-failed"),
            (
                base.replace(b"<html>", b"<other>").replace(b"</html>", b"</other>"),
                "native-extraction-failed",
            ),
            (b'<!DOCTYPE html [<!ENTITY x "x">]>' + base, "native-extraction-failed"),
            (base.replace(b'number="1"', b'number="2"'), "page-order"),
            (layout(1, 2), "page-count"),
            (
                b'<html><body><doc><page width="595" height="842">unexpected</page>'
                b"</doc></body></html>",
                "native-extraction-failed",
            ),
            (base.replace(b'width="595"', b'width="2001"'), "page-geometry"),
            (base.replace(b'width="595"', b'width="unknown"'), "page-geometry"),
            (base.replace(b'width="595"', b""), "page-geometry"),
            (base.replace(b'xMin="50"', b'xMin="nan"'), "word-geometry"),
            (base.replace(b'xMin="50"', b'xMin="unknown"'), "word-geometry"),
            (base.replace(b'xMin="50"', b""), "word-geometry"),
            (base.replace(b'xMax="110"', b'xMax="596"'), "word-geometry"),
            (
                base.replace(b"<line>", b"<other>").replace(b"</line>", b"</other>"),
                "native-extraction-failed",
            ),
            (base.replace(b"PAGE-0001", b"two words"), "native-extraction-failed"),
            (b"x" * (pdf.MAX_OUTPUT + 1), "tool-output-limit"),
        ):
            with self.subTest(reason=reason):
                peer = Peer(1)

                def malformed(_first: int, _last: int, data: bytes = raw) -> bytes:
                    return data

                peer.xml = malformed
                self.assert_failure(self.events(peer), reason)
                self.assertEqual(peer.calls, ["pdfinfo", "pdftotext"])

    def test_middle_failure_and_cumulative_limits(self) -> None:
        for defect, reason in (
            (b"broken", "native-extraction-failed"),
            (b"x" * (pdf.MAX_OUTPUT + 1), "tool-output-limit"),
        ):
            peer = Peer(17)

            def broken(first: int, last: int, data: bytes = defect) -> bytes:
                return layout(first, last) if first == 1 else data

            peer.xml = broken
            events = self.events(peer)
            self.assertEqual(len(events), 2)
            self.assert_failure(events, reason)
            self.assertEqual(peer.ranges, [(1, 8), (9, 16)])
        for cap, maximum, reason in (
            ("MAX_UNITS", 8, "unit-limit"),
            ("MAX_EXCERPT", 72, "excerpt-limit"),
        ):
            with patch.object(pdf, cap, maximum):
                events = self.events(Peer(9))
                self.assertEqual(len(events), 2)
                self.assert_failure(events, reason)
        self.assertEqual((pdf.MAX_UNITS, pdf.MAX_EXCERPT), (128000, 32 * 1024**2))

    def test_mixed_layout_content_fails_even_after_provisional_batch(self) -> None:
        for boundary in (
            b"<html>",
            b"</head>",
            b"<body>",
            b"<doc>",
            b"><flow>",
            b"<flow>",
            b"<block>",
            b"<line>",
            b"</word>",
            b"</line>",
            b"</block>",
            b"</flow>",
            b"</page>",
            b"</doc>",
            b"</body>",
        ):
            for bad_first in (1, 9):
                with self.subTest(boundary=boundary, bad_first=bad_first):
                    peer = Peer(bad_first)

                    def mixed(
                        first: int, last: int, tag: bytes = boundary, bad_page: int = bad_first
                    ) -> bytes:
                        raw = layout(first, last).replace(
                            b"<html>", b"<html><head><title>Metadata</title></head>"
                        )
                        if first == bad_page:
                            replacement = (
                                b">unexpected<flow>" if tag == b"><flow>" else tag + b"unexpected"
                            )
                            return raw.replace(tag, replacement, 1)
                        return raw

                    peer.xml = mixed
                    events = self.events(peer)
                    self.assertEqual(len(events), 1 if bad_first == 1 else 2)
                    self.assert_failure(events, "native-extraction-failed")
                    self.assertEqual(peer.calls, ["pdfinfo"] + ["pdftotext"] * len(events))

    def test_layout_whitespace_and_head_metadata_preserved(self) -> None:
        peer = Peer(1)
        peer.xml = lambda first, last: (
            layout(first, last)
            .replace(b"<html>", b"<html><head><title>Metadata</title><meta name='Creator'/></head>")
            .replace(b"><", b"> \t\r\n<")
        )
        self.assertEqual(self.events(peer), self.events(Peer(1)))

    def test_real_cumulative_unit_ceiling(self) -> None:
        peer = Peer(1000)

        def dense(first: int, last: int) -> bytes:
            pages = []
            for page in range(first, last + 1):
                line = b"<line>" + WORD + b"</line>"
                pages.append(
                    b'<page width="595" height="842"><flow><block>'
                    + line * (129 if page == 1000 else 128)
                    + b"</block></flow></page>"
                )
            return b"<html><body><doc>" + b"".join(pages) + b"</doc></body></html>"

        peer.xml = dense
        emitted = 0
        terminal = None
        for event in pdf.produce(
            io.BytesIO(self.raw), self.revision, self.root, peer, lambda: False
        ):
            if isinstance(event, pdf.PdfBatch):
                emitted += len(event.units)
            else:
                terminal = event
        self.assertEqual(terminal, pdf.PdfTerminal(self.revision, "failed", "unit-limit"))
        self.assertEqual(emitted, 992 * 128)
        self.assertEqual(peer.ranges[-1], (993, 1000))

    def test_real_cumulative_excerpt_ceiling(self) -> None:
        peer = Peer(257)

        def long_excerpt(first: int, last: int) -> bytes:
            size = 1 if first == 257 else 1024**2
            return layout(first, first, WORD.replace(b"marker", b"x" * size)).replace(
                b"</doc>", b'<page width="595" height="842"/>' * (last - first) + b"</doc>"
            )

        peer.xml = long_excerpt
        emitted = 0
        terminal = None
        for event in pdf.produce(
            io.BytesIO(self.raw), self.revision, self.root, peer, lambda: False
        ):
            if isinstance(event, pdf.PdfBatch):
                emitted += sum(len(str(unit["excerpt"]).encode("utf-8")) for unit in event.units)
            else:
                terminal = event
        self.assertEqual(terminal, pdf.PdfTerminal(self.revision, "failed", "excerpt-limit"))
        self.assertEqual(emitted, 32 * 1024**2)
        self.assertEqual(peer.ranges[-1], (257, 257))

    def test_native_error_after_provisional_batch(self) -> None:
        peer = Peer(17)
        for failure in (subprocess.TimeoutExpired("pdftotext", 5), ValueError("tool-warning")):

            def run(
                name: str, args: list[str], scratch: Path, failure: Exception = failure
            ) -> tuple[int, bytes]:
                if name == "pdftotext" and args[1] == "9":
                    raise failure
                return peer(name, args, scratch)

            events = self.events(run)
            self.assertEqual(len(events), 2)
            self.assert_failure(events, "native-extraction-failed")

        def failed(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
            if name == "pdftotext" and args[1] == "9":
                return 1, layout(9, 16)
            return peer(name, args, scratch)

        self.assert_failure(self.events(failed), "native-extraction-failed")

    def test_candidate_deterministic_failure_and_execution_denial(self) -> None:
        raw = document(1001)
        revision = hashlib.sha256(raw).hexdigest()

        def events(peer: Executor) -> list[pdf.PdfBatch | pdf.PdfTerminal]:
            return list(
                pdf.produce(
                    io.BytesIO(raw), revision, self.root, peer, lambda: False, certify_failures=True
                )
            )

        for count, info, reason in (
            (1001, b"Pages: 1001\nEncrypted: no\n", "page-count"),
            (1, b"Pages: 1\nEncrypted: yes\n", "encrypted-or-unknown"),
        ):
            peer = Peer(count)
            peer.info = info
            self.assertEqual(events(peer), [pdf.PdfTerminal(revision, "failed", reason)])

        peer = Peer(17)

        def native_failure(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
            if name == "pdftotext" and args[1] == "9":
                return 1, b""
            return peer(name, args, scratch)

        result = events(native_failure)
        self.assertIsInstance(result[0], pdf.PdfBatch)
        self.assertEqual(
            result[-1], pdf.PdfTerminal(revision, "failed", "native-extraction-failed")
        )

        for failure in (
            subprocess.TimeoutExpired("pdftotext", 5),
            OSError("I/O"),
            ValueError("unexpected"),
        ):

            def unavailable(
                name: str, args: list[str], scratch: Path, failure: Exception = failure
            ) -> tuple[int, bytes]:
                if name == "pdftotext" and args[1] == "9":
                    raise failure
                return peer(name, args, scratch)

            with self.assertRaises(pdf.NativeExecutionError):
                events(unavailable)

        def failed_process(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
            if name == "pdftotext" and args[1] == "9":
                return -9, b""
            return peer(name, args, scratch)

        with self.assertRaises(pdf.NativeExecutionError):
            events(failed_process)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_cancel_and_abandon(self) -> None:
        peer = Peer(9)
        self.assert_failure(self.events(peer, lambda: True), "cancelled")
        self.assertEqual(peer.calls, [])
        stop = False

        def cancelled() -> bool:
            return stop

        stream = pdf.produce(io.BytesIO(self.raw), self.revision, self.root, peer, cancelled)
        self.assertIsInstance(next(stream), pdf.PdfBatch)
        stop = True
        self.assert_failure(list(stream), "cancelled")
        self.assertEqual(peer.ranges, [(1, 8)])
        stop = False
        stream = pdf.produce(io.BytesIO(self.raw), self.revision, self.root, peer, cancelled)
        self.assertIsInstance(next(stream), pdf.PdfBatch)
        stream.close()
        self.assertEqual(list(stream), [])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_cancel_during_tool_and_after_last_batch(self) -> None:
        peer = Peer(9)
        stop = False

        def cancelled() -> bool:
            return stop

        def run(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
            nonlocal stop
            result = peer(name, args, scratch)
            if name == "pdftotext" and args[1] == "9":
                stop = True
            return result

        events = self.events(run, cancelled)
        self.assertEqual(len(events), 2)
        self.assert_failure(events, "cancelled")
        stop = False
        stream = pdf.produce(io.BytesIO(self.raw), self.revision, self.root, peer, cancelled)
        self.assertIsInstance(next(stream), pdf.PdfBatch)
        self.assertIsInstance(next(stream), pdf.PdfBatch)
        stop = True
        self.assert_failure(list(stream), "cancelled")

    def test_source_stream_and_digest_read_once_per_revision(self) -> None:
        raw = b"z" * (pdf.CHUNK_BYTES + 15)
        source = io.BytesIO(raw)
        revision = hashlib.sha256(raw).hexdigest()
        with (
            patch.object(source, "read", wraps=source.read) as read,
            patch("worker.pdf_batched.hashlib.file_digest", wraps=hashlib.file_digest) as digest,
        ):
            events = list(pdf.produce(source, revision, self.root, Peer(300), lambda: False))
            self.assertEqual(
                events[-1], pdf.PdfTerminal(revision, "partial", "native-text-only", 300, 300, 2700)
            )
            self.assertEqual(read.call_count, 3)
            self.assertTrue(all(call.args[0] <= pdf.CHUNK_BYTES for call in read.call_args_list))
            digest.assert_called_once()

    def test_stage_replacement_and_final_digest(self) -> None:
        peer = Peer(9)

        def replace(path: Path) -> None:
            path.unlink()
            path.write_bytes(self.raw)
            path.chmod(0o400)

        peer.change = replace
        events = self.events(peer)
        self.assertEqual(len(events), 3)
        self.assert_failure(events, "source-changed")
        peer.change = lambda _: None
        with patch("worker.pdf_batched.hashlib.file_digest", return_value=hashlib.sha256(b"other")):
            self.assert_failure(self.events(peer), "source-changed")

    def test_tool_cap_restored_even_on_failure(self) -> None:
        with (
            patch(
                "worker.pdf_batched.resource.getrlimit",
                return_value=(resource.RLIM_INFINITY, resource.RLIM_INFINITY),
            ),
            patch("worker.pdf_batched.resource.setrlimit") as limit,
            patch(
                "worker.pdf_batched.pdf_native.run_tool", side_effect=ValueError("tool-warning")
            ) as run,
        ):
            with self.assertRaisesRegex(ValueError, "tool-warning"):
                pdf.run_batched_tool("pdftotext", [], self.root)
            run.assert_called_once_with("pdftotext", [], self.root, max_output=pdf.MAX_OUTPUT)
            self.assertEqual(
                limit.call_args_list[0].args,
                (resource.RLIMIT_FSIZE, (pdf.MAX_OUTPUT, resource.RLIM_INFINITY)),
            )
            self.assertEqual(
                limit.call_args_list[-1].args,
                (resource.RLIMIT_FSIZE, (resource.RLIM_INFINITY, resource.RLIM_INFINITY)),
            )

        inherited = (1024**2, 1024**2)
        with (
            patch("worker.pdf_batched.resource.getrlimit", return_value=inherited),
            patch("worker.pdf_batched.resource.setrlimit") as limit,
            patch("worker.pdf_batched.pdf_native.run_tool", return_value=(0, b"bounded")),
        ):
            self.assertEqual(pdf.run_batched_tool("pdfinfo", [], self.root), (0, b"bounded"))
            self.assertEqual(
                [call.args for call in limit.call_args_list],
                [(resource.RLIMIT_FSIZE, inherited)] * 2,
            )


class MetadataRecoveryTests(BatchedFixture):
    def test_illegal_xml_character_only_in_unused_metadata(self) -> None:
        baseline = self.events(Peer(1))
        for metadata in (
            b"<title>title\x01metadata</title>",
            b"<meta name='Creator' content='\x0cdata'/>",
            b'<meta name="Title" content="\xef\xbf\xbe"/>',
        ):
            with self.subTest(metadata=metadata):
                peer = Peer(1)

                def metadata_layout(first: int, last: int, data: bytes = metadata) -> bytes:
                    return layout(first, last).replace(
                        b"<html>",
                        b'<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" '
                        b'"http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">\n'
                        b'<html xmlns="http://www.w3.org/1999/xhtml"><head>' + data + b"</head>",
                    )

                peer.xml = metadata_layout
                self.assertEqual(self.events(peer), baseline)

    def test_near_limit_metadata_and_rejected_suffix(self) -> None:
        baseline = self.events(Peer(1))
        base = layout(1, 1)
        for suffix in (b"", b"<other/>"):
            with self.subTest(suffix=suffix):
                prefix = b"<html><head><title>bad\x01</title>"
                tail = suffix + b"</head>" + base[len(b"<html>") :]
                count = (pdf.MAX_OUTPUT - len(prefix) - len(tail)) // len(b"<meta/>")
                raw = prefix + b"<meta/>" * count + tail
                self.assertLess(pdf.MAX_OUTPUT - len(raw), len(b"<meta/>"))
                peer = Peer(1)

                def near_limit_layout(_first: int, _last: int, value: bytes = raw) -> bytes:
                    return value

                peer.xml = near_limit_layout
                events = self.events(peer)
                if suffix:
                    self.assert_failure(events, "native-extraction-failed")
                else:
                    self.assertEqual(events, baseline)

    def test_metadata_recovery_does_not_relax_evidence_or_markup(self) -> None:
        base = layout(1, 1)
        for raw in (
            base.replace(b"<html>", b"<html><head><title>bad\x01</title></head>").replace(
                b"PAGE-0001", b"PAGE-\x020001"
            ),
            base.replace(b"<html>", b"<html><head><meta\x01 name='Creator'/></head>"),
            base.replace(b"<html>", b"<html><head><title>bad\x01</title><other/></head>"),
            base.replace(b"<html>", b"<html><head><title>bad\x01</title></head>").replace(
                b'width="595"', b'width="59\x015"'
            ),
            b'<!DOCTYPE html [<!ENTITY x "x">]>'
            + base.replace(b"<html>", b"<html><head><title>bad\x01</title></head>"),
        ):
            with self.subTest(raw=raw):
                peer = Peer(1)

                def malformed(_first: int, _last: int, data: bytes = raw) -> bytes:
                    return data

                peer.xml = malformed
                self.assert_failure(self.events(peer), "native-extraction-failed")


if __name__ == "__main__":
    unittest.main()
