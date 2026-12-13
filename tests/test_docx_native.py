"""Public synthetic controls; actual donor activation remains separate."""

import unittest
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from tests.check_p1b_docx import authority, check
from tests.p1b_docx_fixtures import archive, nested, nested_body, paragraph, parts
from worker.docx_native import extract
from worker.docx_package import MAX_INPUT, safe_xml


class DocxControls(unittest.TestCase):
    def test_frozen_nested(self) -> None:
        specs = authority()
        self.assertEqual(sum(len(s["body"]) + len(s["furniture"]) for s in specs.values()), 21)
        self.assertEqual(check(nested(), specs["nested-v2.docx"]), (9, 8))
        with self.assertRaisesRegex(ValueError, "fixture-identity"):
            check(nested() + b"x", specs["nested-v2.docx"])

    def test_invalid_archive(self) -> None:
        for raw in (b"", b"bad", b"x" * (MAX_INPUT + 1), archive({"../x.xml": b"<x/>"})):
            with self.subTest(raw=raw[:10]):
                self.assertEqual(extract(raw)["outcome"], "failed")
        for name in (
            "word/vbaProject.bin",
            "word/ActiveX/x.xml",
            "word/DOCUMENT.XML",
            "word//x.xml",
        ):
            data = parts(paragraph("text"))
            data[name] = b"<x/>"
            with self.subTest(name=name):
                self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_all_xml_parts_and_external_relationships(self) -> None:
        for raw in (
            b'<!DOCTYPE x [<!ENTITY a "value">]><x>&a;</x>',
            b"<x>\x00</x>",
            b"\xff",
            b"<x>",
        ):
            data = parts(paragraph("safe"))
            data["word/unused.xml"] = raw
            with self.subTest(raw=raw):
                self.assertEqual(extract(archive(data))["outcome"], "failed")
        data = parts(paragraph("safe"))
        data["_rels/.rels"] = data["_rels/.rels"].replace(
            b'Target="word/document.xml"',
            b'TargetMode="External" Target="https://invalid.example/"',
        )
        self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_bounds_and_symlink(self) -> None:
        for raw in (b"<x>" * 65 + b"</x>" * 65, b"<x>" + b"x" * 1048576 + b"</x>"):
            with self.assertRaisesRegex(ValueError, "xml-limit"):
                safe_xml(raw)
        buf = BytesIO()
        with ZipFile(buf, "w", ZIP_DEFLATED) as out:
            out.writestr("word/x.xml", b"x" * 500000)
        self.assertEqual(extract(buf.getvalue())["outcome"], "failed")
        buf = BytesIO()
        with ZipFile(buf, "w") as out:
            info = ZipInfo("word/link.xml")
            info.external_attr = 0o120777 << 16
            out.writestr(info, "target")
        self.assertEqual(extract(buf.getvalue())["outcome"], "failed")

    def test_unsupported_content_never_complete(self) -> None:
        for body in (
            "<w:p><w:r><w:t>before</w:t><w:drawing/></w:r></w:p>",
            "<w:sdt><w:sdtContent>" + paragraph("hidden") + "</w:sdtContent></w:sdt>",
            nested_body().replace('<w:gridSpan w:val="2"/>', "<w:vMerge/>"),
            "",
        ):
            with self.subTest(body=body[:20]):
                result = extract(archive(parts(body)))
                self.assertEqual(result["outcome"], "partial")
                self.assertTrue(result["reasons"])

    def test_run_text_exact_and_tabs(self) -> None:
        result = extract(
            archive(
                parts(
                    "<w:p><w:r><w:t>one</w:t><w:tab/><w:t>два</w:t><w:br/><w:t>three</w:t></w:r></w:p>"
                )
            )
        )
        self.assertEqual(result["outcome"], "complete")
        units = result["units"]
        self.assertIsInstance(units, list)
        assert isinstance(units, list)
        self.assertEqual(units[0]["excerpt"], "one\tдва\nthree")
        self.assertEqual(units[0]["locator"]["endChar"], len("one\tдва\nthree"))

    def test_unsupported_mixed_run_and_paragraph_content(self) -> None:
        run = "<w:r><w:t>visible</w:t>{}</w:r>"
        invalid = (
            "<w:p>unexpected" + run.format("") + "</w:p>",
            "<w:p>" + run.format("") + "unexpected</w:p>",
            "<w:p><w:r>unexpected<w:t>visible</w:t></w:r></w:p>",
            "<w:p>" + run.format("unexpected") + "</w:p>",
            "<w:p>" + run.format("<w:tab>unexpected</w:tab>") + "</w:p>",
            "<w:p>" + run.format("<w:tab><w:t>unexpected</w:t></w:tab>") + "</w:p>",
            "<w:p>" + run.format("<w:br>unexpected</w:br>") + "</w:p>",
            "<w:p>" + run.format("<w:br><w:t>unexpected</w:t></w:br>") + "</w:p>",
        )
        for malformed in invalid:
            with self.subTest(malformed=malformed):
                result = extract(archive(parts(malformed + paragraph("retained"))))
                self.assertEqual(result["outcome"], "partial")
                self.assertEqual(result["reasons"], ["unsupported-paragraph-content"])
                units = result["units"]
                assert isinstance(units, list)
                self.assertEqual([u["excerpt"] for u in units], ["retained"])
                self.assertEqual(units[0]["locator"]["path"], [0, 1])

    def test_formatted_xml_whitespace_preserves_supported_text(self) -> None:
        body = (
            '<w:p>\n  <w:r>\n    <w:t xml:space="preserve"> a </w:t>\n'
            "    <w:tab/>\n    <w:t>б</w:t><w:br/><w:t>c</w:t>\n  </w:r>\n</w:p>"
        )
        result = extract(archive(parts(body)))
        self.assertEqual(result["outcome"], "complete")
        units = result["units"]
        assert isinstance(units, list)
        self.assertEqual([u["excerpt"] for u in units], [" a \tб\nc"])

    def test_furniture_and_original_part_identity(self) -> None:
        data = parts(
            paragraph("body")
            + '<w:sectPr><w:headerReference xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="header"/></w:sectPr>'
        )
        data["word/_rels/document.xml.rels"] = (
            b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="header" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'
        )
        data["word/header1.xml"] = (
            b'<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>header text</w:t></w:r></w:p></w:hdr>'
        )
        result = extract(archive(data))
        self.assertEqual(result["outcome"], "partial")
        units = result["units"]
        assert isinstance(units, list)
        self.assertEqual([u["excerpt"] for u in units], ["body", "header text"])
        self.assertEqual(units[1]["label"], "furniture")
        self.assertEqual(units[1]["locator"]["part"], "word/header1.xml")
        self.assertEqual(units[1]["locator"]["path"], [0])
        data["word/_rels/document.xml.rels"] = data["word/_rels/document.xml.rels"].replace(
            b'Target="header1.xml"', b'Target="../../header1.xml"'
        )
        self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_unsupported_parts_and_xml_encoding(self) -> None:
        data = parts(paragraph("body"))
        data["word/footnotes.xml"] = b"<footnotes/>"
        self.assertEqual(extract(archive(data))["outcome"], "partial")
        for raw in (
            b'<?xml version="1.0" encoding="UTF-16"?><x/>',
            b'<?xml-stylesheet href="https://example.invalid/x"?><x/>',
        ):
            with self.assertRaises(ValueError):
                safe_xml(raw)
        self.assertEqual(
            safe_xml(b'<?xml version="1.0" encoding="UTF-8"?><x><!-- comment --></x>').tag, "x"
        )

    def test_bad_content_type_and_relationship_identity(self) -> None:
        data = parts(paragraph("body"))
        original = data["[Content_Types].xml"]
        for invalid in (
            original.replace(b"document.main+xml", b"document.macroEnabled.main+xml"),
            original.replace(b"/word/document.xml", b"/word/missing.xml"),
        ):
            data["[Content_Types].xml"] = invalid
            self.assertEqual(extract(archive(data))["outcome"], "failed")
        data["[Content_Types].xml"] = original
        original_rels = data["_rels/.rels"]
        for target in (
            b"http://example.invalid",
            b"word/missing.xml",
            b"../word/document.xml",
            b"word/%64ocument.xml",
        ):
            data["_rels/.rels"] = original_rels.replace(
                b'Target="word/document.xml"', b'Target="' + target + b'"'
            )
            self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_content_type_consistency(self) -> None:
        data = parts(paragraph("safe"))
        original = data["[Content_Types].xml"]
        for entry in (
            b'<Default Extension="xml" ContentType="application/xml"/>',
            b'<Override PartName="/word/document.xml" ContentType="application/xml"/>',
        ):
            data["[Content_Types].xml"] = original.replace(b"</Types>", entry + b"</Types>")
            self.assertEqual(extract(archive(data))["outcome"], "failed")
        data["word/hidden.png"] = b"<!DOCTYPE x><x/>"
        data["[Content_Types].xml"] = original.replace(
            b"</Types>",
            b'<Override PartName="/word/hidden.png" ContentType="application/xml"/></Types>',
        )
        self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_misnamed_relationships(self) -> None:
        data = parts(paragraph("safe"))
        data["word/hidden.xml"] = data["_rels/.rels"]
        self.assertEqual(extract(archive(data))["outcome"], "failed")
        data["word/hidden.xml"] = b"<x/>"
        data["[Content_Types].xml"] = data["[Content_Types].xml"].replace(
            b"</Types>",
            b'<Override PartName="/word/hidden.xml" '
            b'ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>',
        )
        self.assertEqual(extract(archive(data))["outcome"], "failed")

    def test_dos_directory_entry(self) -> None:
        buf = BytesIO()
        with ZipFile(buf, "w") as out:
            info = ZipInfo("word/directory.xml")
            info.create_system = 0
            info.external_attr = 0x10
            out.writestr(info, "<x/>")
        self.assertEqual(extract(buf.getvalue())["outcome"], "failed")

    def test_malformed_grid_is_not_complete(self) -> None:
        body = nested_body().replace("w:gridCol", "w:bogus")
        result = extract(archive(parts(body)))
        self.assertEqual(result["outcome"], "partial")
        self.assertEqual(result["reasons"], ["unsupported-table-structure"])
