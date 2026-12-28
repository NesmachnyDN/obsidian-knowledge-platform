"""Static fixture and locator controls. Real Poppler runs only in the opt-in job."""

import hashlib
import tempfile
import unittest
from pathlib import Path

from tests.check_p1b_docx import authority as docx_authority
from tests.check_p1b_pdf import authority, check_info, check_input, locate
from tests.p1b_pdf_fixtures import fixtures
from worker.pdf_native import pages, positive

XML = b"""<html><body><doc><page width="595" height="842">
<line><word xMin="10" yMin="20" xMax="25" yMax="30">Exact</word>
<word xMin="26" yMin="20" xMax="44" yMax="30">anchor</word></line>
<line><word xMin="10" yMin="40" xMax="25" yMax="50">Other</word></line>
</page></doc></body></html>"""


class PdfControls(unittest.TestCase):
    def test_frozen_bytes_and_authority(self) -> None:
        docs = authority()
        self.assertEqual(len(docs), 5)
        self.assertEqual(sum(len(s["anchors"]) for s in docs.values()), 18)
        for name, raw in fixtures().items():
            self.assertEqual(hashlib.sha256(raw).hexdigest(), docs[name]["sha256"])
            self.assertEqual(len(raw), docs[name]["bytes"])
        self.assertNotEqual(docs["blank-v2.pdf"]["sha256"], docs["columns-v2.pdf"]["sha256"])

    def test_retained_native_qualification_inputs(self) -> None:
        root = Path(__file__).parent / "fixtures/p1b-retired-donor"
        pdf_specs = authority()
        for name in ("policy.pdf", "scan.pdf", "malformed.pdf"):
            check_input(root / name, pdf_specs[name])
        raw = (root / "policy.docx").read_bytes()
        docx = docx_authority()["policy.docx"]
        self.assertEqual(len(raw), docx["bytes"])
        self.assertEqual(hashlib.sha256(raw).hexdigest(), docx["sha256"])

    def test_exact_input_and_tamper(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "blank-v2.pdf"
            raw = fixtures()[path.name]
            spec = authority()[path.name]
            path.write_bytes(raw)
            check_input(path, spec)
            path.write_bytes(raw[:-1] + b"X")
            with self.assertRaisesRegex(ValueError, "fixture-digest"):
                check_input(path, spec)
            path.unlink()
            path.symlink_to("missing")
            with self.assertRaisesRegex(ValueError, "fixture-identity"):
                check_input(path, spec)

    def test_page_and_word_locator(self) -> None:
        layout = pages(XML, 1)
        hit = locate("Exact anchor", 1, layout[0])
        self.assertEqual(tuple(hit), (1, 1, 0, 2, (10, 20, 44, 30)))
        with self.assertRaisesRegex(ValueError, "anchor-missing-or-ambiguous"):
            locate("anchor Other", 1, layout[0])
        with self.assertRaisesRegex(ValueError, "anchor-missing-or-ambiguous"):
            locate("Exact", 1, layout[0] * 2)
        with self.assertRaisesRegex(ValueError, "page-count"):
            pages(XML, 2)
        with self.assertRaisesRegex(ValueError, "word-geometry"):
            pages(XML.replace(b'xMax="44"', b'xMax="644"'), 1)
        with self.assertRaisesRegex(ValueError, "xml-limit"):
            pages(b"<!ENTITY bad>" + XML, 1)

    def test_pdfinfo_and_nonzero_stdout_refusal(self) -> None:
        check_info(b"Pages: 2\nEncrypted: no\n", 2)
        with self.assertRaisesRegex(ValueError, "encrypted-or-unknown"):
            check_info(b"Pages: 2\nEncrypted: yes\n", 2)
        with self.assertRaisesRegex(ValueError, "page-count"):
            check_info(b"Pages: 3\nEncrypted: no\n", 2)
        with self.assertRaisesRegex(ValueError, "tool-failed"):
            positive((1, b"not evidence"))
