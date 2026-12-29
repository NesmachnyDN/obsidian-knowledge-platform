"""Synthetic controls for the fixed, inactive DOCX scale producer."""

import hashlib
import random
import struct
import unittest
import zlib
from io import BytesIO
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from tests.check_docx_scale import (
    authority,
    check_gold,
    check_jpeg,
    check_png,
    independent_inventory,
    observed_scale,
)
from tests.docx_scale_fixtures import SHAPES, authored_parts, fixture, pack
from tests.p1b_docx_fixtures import archive, paragraph, parts
from worker.docx_native import extract
from worker.docx_scale import PROFILE, extract_scale
from worker.docx_scale_package import decoded_chunks, scale_package

BASE = "worker.docx_scale_package."
MAIN = "word/document.xml"
STYLES = "word/styles.xml"
IMAGE = "word/media/sensor1.png"
RELS = "word/_rels/document.xml.rels"


def offsets(raw: bytes, name: str) -> tuple[ZipInfo, int, int]:
    with ZipFile(BytesIO(raw)) as zipped:
        item = zipped.getinfo(name)
    local = item.header_offset
    length, extra = struct.unpack_from("<HH", raw, local + 26)
    central = struct.unpack_from("<I", raw, raw.rfind(b"PK\x05\x06") + 16)[0]
    while True:
        name_len, extra_len, comment_len = struct.unpack_from("<3H", raw, central + 28)
        if raw[central + 46 : central + 46 + name_len] == name.encode():
            break
        central += 46 + name_len + extra_len + comment_len
    return item, local + 30 + length + extra, central


def rewrite_fields(
    raw: bytes, name: str, offset: int, central_offset: int, value: int, fmt: str = "I"
) -> bytes:
    item, _, central = offsets(raw, name)
    data = bytearray(raw)
    struct.pack_into("<" + fmt, data, item.header_offset + offset, value)
    struct.pack_into("<" + fmt, data, central + central_offset, value)
    return bytes(data)


def metadata_archive() -> bytes:
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_STORED) as zipped:
        zipped.comment = b"ordinary archive comment"
        for name, value in parts(paragraph("ordinary metadata")).items():
            info = ZipInfo(name)
            info.extra = struct.pack("<HHQQ", 0xCAFE, 16, len(value), len(value))
            info.comment = b"ordinary member comment"
            zipped.writestr(info, value)
    return stream.getvalue()


def opaque_emf_parts(mime: bytes = b"image/emf") -> dict[str, bytes]:
    # Authored minimal header, one fixed-size control record and EOF. The
    # parser must only inspect the header; the underlying picture is opaque.
    data = authored_parts(SHAPES["small"])
    header = bytearray(88)
    struct.pack_into("<II", header, 0, 1, len(header))
    struct.pack_into("<4I", header, 40, 0x464D4520, 0x10000, 120, 3)
    struct.pack_into("<H", header, 56, 1)
    payload = bytes(header) + struct.pack("<3I", 17, 12, 1) + struct.pack("<5I", 14, 20, 0, 0, 20)
    del data[IMAGE]
    data["word/media/sensor1.emf"] = payload
    data[RELS] = data[RELS].replace(b"media/sensor1.png", b"media/sensor1.emf")
    name = "[Content_Types].xml"
    data[name] = data[name].replace(
        b"</Types>", b'<Default Extension="emf" ContentType="' + mime + b'"/></Types>'
    )
    return data


class NonSeekable(BytesIO):
    def seek(self, offset: int, whence: int = 0) -> int:
        raise OSError("nonseekable synthetic writer")


class DocxScaleControls(unittest.TestCase):
    def assert_failed(self, raw: bytes, reason: str | None = None) -> None:
        result = extract_scale(raw)
        self.assertEqual(result["revision"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result["profile"], PROFILE)
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["properties"], [])
        self.assertEqual(result["units"], [])
        self.assertTrue(result["reasons"])
        if reason is not None:
            self.assertEqual(result["reasons"], [reason])

    def test_small_frozen_gold_and_v1(self) -> None:
        raw = fixture("small")
        independent_inventory(raw, "small")
        check_gold(raw, "small", extract_scale(raw))
        check_gold(raw, "small", extract(raw), baseline=True)
        trees, rels, unknown = scale_package(raw)
        self.assertEqual(set(trees), {MAIN, "word/header1.xml"})
        self.assertEqual(rels["image1"][1], IMAGE)
        self.assertTrue(unknown)
        observed, retained, binary = observed_scale(raw, authority("small"))
        check_gold(raw, "small", observed)
        self.assertEqual((retained, binary), (authority("small")["retained_xml_bytes"], 0))

    def test_raster_contents_and_opc_relationship(self) -> None:
        data = authored_parts(SHAPES["small"])
        check_png(data[IMAGE], 48, 40)
        check_jpeg(data["word/media/swatch.jpeg"])
        self.assertIn(b'Target="media/sensor1.png"', data[RELS])
        self.assertIn(b'r:embed="image1"', data[MAIN])
        self.assertIn(b'ContentType="image/png"', data["[Content_Types].xml"])

    def test_opaque_emf_preserves_only_existing_text_evidence(self) -> None:
        baseline = extract_scale(fixture("small"))
        for mime in (b"image/emf", b"image/x-emf"):
            with self.subTest(mime=mime):
                raw = pack(opaque_emf_parts(mime))
                result = extract_scale(raw)
                self.assertEqual(result["revision"], hashlib.sha256(raw).hexdigest())
                self.assertEqual(result["profile"], PROFILE)
                self.assertEqual(result["outcome"], "partial")
                self.assertEqual(result["units"], baseline["units"])
                self.assertEqual(result["reasons"], baseline["reasons"])
                self.assertEqual(result["properties"], [])
                self.assertEqual(extract(raw)["outcome"], "failed")
                trees, _, unknown = scale_package(raw)
                self.assertEqual(set(trees), {MAIN, "word/header1.xml"})
                self.assertTrue(unknown)

    def test_opaque_emf_rejects_bad_type_name_and_header(self) -> None:
        name = "word/media/sensor1.emf"
        data = opaque_emf_parts()
        original = data[name]
        for offset, value in (
            (0, 2),
            (4, 87),
            (4, 89),
            (4, 92 + len(original)),
            (40, 0),
            (48, 119),
            (52, 2),
            (52, 99),
        ):
            altered = bytearray(original)
            struct.pack_into("<I", altered, offset, value)
            data[name] = bytes(altered)
            with self.subTest(offset=offset, value=value):
                self.assert_failed(pack(data), "invalid-image-signature")
        data[name] = original[:80]
        self.assert_failed(pack(data), "invalid-image-signature")
        unaligned = bytearray(original + b"x")
        struct.pack_into("<I", unaligned, 48, len(unaligned))
        data[name] = bytes(unaligned)
        self.assert_failed(pack(data), "invalid-image-signature")
        self.assert_failed(pack(opaque_emf_parts(b"image/svg+xml")), "part-content-type-mismatch")
        data = opaque_emf_parts()
        data["word/other/sensor1.emf"] = data.pop(name)
        data[RELS] = data[RELS].replace(b"media/sensor1.emf", b"other/sensor1.emf")
        self.assert_failed(pack(data), "part-content-type-mismatch")

    def test_opaque_emf_requires_actual_internal_image_reference(self) -> None:
        data = opaque_emf_parts()
        original = data[RELS]
        for relation in (
            original.replace(
                b'/image" Target="media/sensor1.emf"', b'/styles" Target="media/sensor1.emf"'
            ),
            original.replace(
                b'Target="media/sensor1.emf"', b'TargetMode="External" Target="media/sensor1.emf"'
            ),
            original.replace(
                b'/image" Target="media/sensor1.emf"', b'/oleObject" Target="media/sensor1.emf"'
            ),
            original.replace(
                b"</Relationships>",
                b'<Relationship Id="extra" Type="urn:other" Target="media/sensor1.emf"/></Relationships>',
            ),
        ):
            data[RELS] = relation
            self.assert_failed(pack(data))
        data[RELS] = original
        data[MAIN] = data[MAIN].replace(b'r:embed="image1"', b'r:embed="image2"')
        self.assert_failed(pack(data), "invalid-image-reference")
        data = opaque_emf_parts()
        data[STYLES] = b"<?unsafe pi?><x/>"
        self.assert_failed(pack(data), "unsafe-xml")

    def test_normal_text_and_partial_boundaries(self) -> None:
        raw = archive(parts(paragraph("Один exact 😀")))
        result = extract_scale(raw)
        self.assertEqual(result["outcome"], "complete")
        self.assertEqual(result["units"], extract(raw)["units"])
        for body in ("", "<w:p><w:r><w:drawing/></w:r></w:p>"):
            result = extract_scale(archive(parts(body)))
            self.assertEqual(result["outcome"], "partial")
            self.assertEqual(result["units"], [])
            reasons = result["reasons"]
            assert isinstance(reasons, list)
            self.assertIn("empty-content-unverified", reasons)

    def test_archive_shape_and_metadata(self) -> None:
        raw = fixture("small")
        for invalid in (b"", b"not ZIP", raw[:-1], b"prefix" + raw, raw + b"trailing"):
            self.assert_failed(invalid)
        for name in (
            "../x.xml",
            "word//x.xml",
            "word/DOCUMENT.XML",
            "word/vbaProject.xml",
            "word/ActiveX/data.xml",
            "word/" + "x" * 256 + ".xml",
        ):
            with self.subTest(name=name):
                entries = parts(paragraph("early"))
                entries[name] = b"<x/>"
                self.assert_failed(archive(entries))
        for flags in (1, 0x40, 0x20):
            self.assert_failed(rewrite_fields(raw, IMAGE, 6, 8, flags, "H"))
        self.assert_failed(rewrite_fields(raw, IMAGE, 8, 10, 12, "H"))
        for attributes in (0x10, 0o120777 << 16):
            data = bytearray(raw)
            _, _, index = offsets(raw, IMAGE)
            struct.pack_into("<I", data, index + 38, attributes)
            self.assert_failed(bytes(data), "unsafe-archive-entry")
        data = bytearray(raw)
        _, _, index = offsets(raw, IMAGE)
        struct.pack_into("<I", data, index + 42, 0)
        self.assert_failed(bytes(data), "archive-overlap-or-prefix")
        # Same distinct name in local/central records is also refused.
        duplicate = pack({"word/a.xml": b"<a/>", "word/b.xml": b"<b/>"}).replace(
            b"word/b.xml", b"word/a.xml"
        )
        self.assert_failed(duplicate, "unsafe-archive-entry")

    def test_central_member_zip64(self) -> None:
        raw = metadata_archive()
        item, _, central = offsets(raw, MAIN)
        extra = central + 46 + len(MAIN)
        data = bytearray(raw)
        struct.pack_into("<H", data, extra, 0x0001)
        # ZIP64 extra alone is refused even when the ordinary fields are intact.
        self.assert_failed(bytes(data), "unsupported-archive-zip64")
        struct.pack_into("<2I", data, central + 20, 0xFFFFFFFF, 0xFFFFFFFF)
        # Ordinary EOCD and local header, with ZIP64 sizes only in the directory.
        # ZipFile normalizes the central sizes, and the original XML still reads.
        with ZipFile(BytesIO(data)) as zipped:
            self.assertEqual(zipped.getinfo(MAIN).file_size, item.file_size)
            self.assertEqual(zipped.getinfo(MAIN).compress_size, item.compress_size)
            self.assertEqual(zipped.read(MAIN), parts(paragraph("ordinary metadata"))[MAIN])
        self.assert_failed(bytes(data), "unsupported-archive-zip64")
        for field in (20, 24, 42):
            with self.subTest(field=field):
                sentinel = bytearray(raw)
                struct.pack_into("<I", sentinel, central + field, 0xFFFFFFFF)
                self.assert_failed(bytes(sentinel), "unsupported-archive-zip64")

    def test_local_member_zip64(self) -> None:
        raw = metadata_archive()
        item, _, _ = offsets(raw, MAIN)
        data = bytearray(raw)
        struct.pack_into("<H", data, item.header_offset + 30 + len(MAIN), 0x0001)
        with ZipFile(BytesIO(data)) as zipped:
            self.assertEqual(zipped.read(MAIN), parts(paragraph("ordinary metadata"))[MAIN])
        self.assert_failed(bytes(data), "unsupported-archive-zip64")
        for field in (18, 22):
            with self.subTest(field=field):
                sentinel = bytearray(raw)
                struct.pack_into("<I", sentinel, item.header_offset + field, 0xFFFFFFFF)
                self.assert_failed(bytes(sentinel), "unsupported-archive-zip64")

    def test_central_member_disk_and_consumption(self) -> None:
        raw = metadata_archive()
        item, _, central = offsets(raw, MAIN)
        result = extract_scale(raw)
        self.assertEqual(result["outcome"], "complete")
        self.assertEqual(result["revision"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result["units"], extract(raw)["units"])
        for disk in (1, 0xFFFF):
            with self.subTest(disk=disk):
                data = bytearray(raw)
                struct.pack_into("<H", data, central + 34, disk)
                self.assert_failed(bytes(data), "invalid-archive-directory")
        # The final member's comment ends at the ordinary EOCD; claim one more byte.
        data = bytearray(raw)
        struct.pack_into("<H", data, central + 32, len(item.comment) + 1)
        self.assert_failed(bytes(data), "invalid-archive-directory")

    def test_member_extra_field_consumption(self) -> None:
        raw = metadata_archive()
        item, _, central = offsets(raw, MAIN)
        for extra in (central + 46 + len(MAIN), item.header_offset + 30 + len(MAIN)):
            # Keep record sizes intact and alter only one copy of the extra field.
            for trailing in (1, 2, 3):
                with self.subTest(extra=extra, trailing=trailing):
                    data = bytearray(raw)
                    struct.pack_into("<H", data, extra + 2, 16 - trailing)
                    data[extra + 20 - trailing : extra + 20] = b"\x01\x00\x10"[:trailing]
                    self.assert_failed(bytes(data), "invalid-archive-extra")
            with self.subTest(extra=extra, payload="truncated"):
                data = bytearray(raw)
                struct.pack_into("<H", data, extra + 2, 17)
                self.assert_failed(bytes(data), "invalid-archive-extra")
            with self.subTest(extra=extra, payload="two ordinary fields"):
                data = bytearray(raw)
                struct.pack_into("<H", data, extra + 2, 12)
                struct.pack_into("<HH", data, extra + 16, 0xBEEF, 0)
                result = extract_scale(bytes(data))
                self.assertEqual(result["outcome"], "complete")
                self.assertEqual(result["units"], extract(raw)["units"])

    def test_crc_and_stream_termination(self) -> None:
        raw = fixture("small")
        item, start, _ = offsets(raw, IMAGE)
        corrupt = bytearray(raw)
        corrupt[start + item.compress_size - 1] ^= 0x80
        self.assert_failed(bytes(corrupt), "archive-crc-or-size-mismatch")
        compressed_image, _, _ = offsets(raw, "word/media/sensor2.png")
        self.assertEqual(compressed_image.compress_type, ZIP_DEFLATED)
        self.assert_failed(
            rewrite_fields(raw, "word/media/sensor2.png", 14, 16, compressed_image.CRC ^ 1),
            "archive-crc-or-size-mismatch",
        )
        for part in (MAIN, STYLES):
            item, start, _ = offsets(raw, part)
            self.assertEqual(item.compress_type, ZIP_DEFLATED)
            # Truncation hidden behind consistent local/central compressed sizes.
            self.assert_failed(rewrite_fields(raw, part, 18, 20, item.compress_size - 1))
            # Deliberately lie about size AND CRC of a prefix. ZipExtFile can
            # stop at the advertised size; bounded raw inflation must detect it.
            with ZipFile(BytesIO(raw)) as zipped:
                prefix = zipped.read(part)[:-1]
            forged = rewrite_fields(raw, part, 22, 24, len(prefix))
            forged = rewrite_fields(forged, part, 14, 16, zlib.crc32(prefix))
            self.assert_failed(forged, "archive-size-mismatch")
            self.assert_failed(
                rewrite_fields(raw, part, 14, 16, item.CRC ^ 1), "archive-crc-or-size-mismatch"
            )
        # Truncate the actual final XML DEFLATE stream and move the directory,
        # removing the otherwise detectable gap between member and directory.
        item, start, _ = offsets(raw, STYLES)
        truncated = bytearray(rewrite_fields(raw, STYLES, 18, 20, item.compress_size - 1))
        del truncated[start + item.compress_size - 1]
        tail = truncated.rfind(b"PK\x05\x06")
        directory = struct.unpack_from("<I", truncated, tail + 16)[0]
        struct.pack_into("<I", truncated, tail + 16, directory - 1)
        self.assert_failed(bytes(truncated), "archive-compression-mismatch")
        # Stored member with compressed size claiming the following record.
        image, _, _ = offsets(raw, IMAGE)
        self.assert_failed(rewrite_fields(raw, IMAGE, 18, 20, image.compress_size + len(raw)))

    def test_deflate_final_buffered_output_and_trailing_bytes(self) -> None:
        data = random.Random(142).randbytes(15) + b"a" * (65537 - 15)
        compressor = zlib.compressobj(1, wbits=-15)
        encoded = compressor.compress(data) + compressor.flush()
        self.assertLessEqual(len(data), 200 * len(encoded))
        chunks = list(decoded_chunks(memoryview(encoded), ZIP_DEFLATED))
        self.assertEqual(b"".join(chunks), data)
        self.assertTrue(all(len(chunk) <= 65536 for chunk in chunks))
        with self.assertRaisesRegex(ValueError, "archive-compression-mismatch"):
            list(decoded_chunks(memoryview(encoded + b"trailing"), ZIP_DEFLATED))

    def test_streaming_data_descriptors(self) -> None:
        stream = NonSeekable()
        with ZipFile(stream, "w", ZIP_DEFLATED) as zipped:
            for name, value in parts(paragraph("descriptor text")).items():
                zipped.writestr(name, value)
        raw = stream.getvalue()
        self.assertEqual(extract_scale(raw)["outcome"], "complete")
        item, start, _ = offsets(raw, MAIN)
        self.assertEqual(item.flag_bits & 8, 8)
        corrupt = bytearray(raw)
        corrupt[start + item.compress_size + 4] ^= 1
        self.assert_failed(bytes(corrupt), "archive-header-mismatch")

    def test_all_xml_and_relations(self) -> None:
        for value in (
            b"<x/>broken",
            b"\xff",
            b"<x>\x00</x>",
            b'<?xml version="1.0" encoding="UTF-16"?><x/>',
            b'<!DOCTYPE x [<!ENTITY a "bad">]><x>&a;</x>',
            b"<?unsafe pi?><x/>",
            b"<x>" * 65 + b"</x>" * 65,
        ):
            data = parts(paragraph("early"))
            data[STYLES] = value
            with self.subTest(value=value[:32]):
                self.assert_failed(archive(data))
        raw = authored_parts(SHAPES["small"])
        original = raw[RELS]
        for altered in (
            original.replace(
                b'Target="media/sensor1.png"',
                b'TargetMode="External" Target="https://invalid.example/a.png"',
            ),
            original.replace(b'Target="media/sensor1.png"', b'Target="../../escape.png"'),
            original.replace(b'Target="media/sensor1.png"', b'Target="missing.png"'),
            original.replace(b'Target="media/sensor1.png"', b'Target="styles.xml"'),
            original.replace(b'/image"', b'/oleObject"'),
            original.replace(b'Id="image1"', b'Id="missing"'),
            original.replace(b'Id="image2"', b'Id="image1"'),
        ):
            raw[RELS] = altered
            with self.subTest(altered=altered[:150]):
                self.assert_failed(pack(raw))
        raw[RELS] = original
        raw["word/_rels/styles.xml.rels"] = original.replace(
            b'Target="media/sensor1.png"',
            b'TargetMode="External" Target="https://invalid.example/a.png"',
        )
        self.assert_failed(pack(raw))
        del raw["word/_rels/styles.xml.rels"]
        image = raw[IMAGE]
        for invalid_image in (b"", b"<!DOCTYPE x><x/>"):
            raw[IMAGE] = invalid_image
            self.assert_failed(pack(raw), "invalid-image-signature")
        raw[IMAGE] = image
        types = raw["[Content_Types].xml"]
        for altered in (
            types.replace(b"image/png", b"application/xml"),
            types.replace(b"document.main+xml", b"document.macroEnabled.main+xml"),
        ):
            raw["[Content_Types].xml"] = altered
            self.assert_failed(pack(raw))

    def test_classifies_malformed_declarations_without_relaxing_refusal(self) -> None:
        data = parts(paragraph("safe synthetic text"))
        types = data["[Content_Types].xml"]
        for altered, reason in (
            (
                types.replace(b'ContentType="application/xml"', b'ContentType=""'),
                "invalid-content-types",
            ),
            (types.replace(b'ContentType="application/xml"', b""), "invalid-content-types"),
            (
                types.replace(b"document.main+xml", b"document.macroEnabled.main+xml"),
                "active-content-type",
            ),
        ):
            data["[Content_Types].xml"] = altered
            self.assert_failed(archive(data), reason)
        data["[Content_Types].xml"] = types
        rels = data["_rels/.rels"]
        for altered, reason in (
            (
                rels.replace(
                    b'Target="word/document.xml"',
                    b'TargetMode="External" Target="https://invalid.example/a"',
                ),
                "external-or-invalid-relationship",
            ),
            (
                rels.replace(
                    b'Target="word/document.xml"',
                    b'TargetMode="Unknown" Target="word/document.xml"',
                ),
                "invalid-relationship",
            ),
            (rels.replace(b"<Relationship Id=", b"<Unexpected Id="), "invalid-relationship"),
        ):
            data["_rels/.rels"] = altered
            self.assert_failed(archive(data), reason)

    def test_archive_limits_and_ratio(self) -> None:
        raw = fixture("small")
        for name, ceiling, reason in (
            ("MAX_INPUT", len(raw) - 1, "source-limit"),
            ("MAX_ENTRIES", 8, "archive-limit"),
            ("MAX_DIRECTORY", 100, "archive-limit"),
            ("MAX_MEMBER", 1000, "archive-member-limit"),
            ("MAX_EXPANDED", 20000, "archive-limit"),
        ):
            with self.subTest(name=name), patch(BASE + name, ceiling):
                self.assert_failed(raw, reason)
        data = parts(paragraph("early"))
        data[STYLES] = b"<x>" + b"x" * 1000000 + b"</x>"
        self.assert_failed(pack(data), "unsafe-archive-entry")

    def test_xml_and_output_budgets_are_atomic(self) -> None:
        raw = fixture("small")
        for name, ceiling, reason in (
            ("MAX_XML", 1000, "xml-byte-limit"),
            ("MAX_XML_TOTAL", 8000, "xml-byte-limit"),
            ("MAX_NODES", 50, "xml-limit"),
            ("MAX_NODES_TOTAL", 170, "xml-limit"),
            ("MAX_RETAINED_XML", 7000, "retained-xml-limit"),
        ):
            with self.subTest(name=name), patch(BASE + name, ceiling):
                self.assert_failed(raw, reason)
        spec = authority("small")
        with patch("worker.docx_scale.MAX_UNITS", spec["gold_units"] - 1):
            self.assert_failed(raw, "unit-limit")
        with patch("worker.docx_scale.MAX_EXCERPT_BYTES", spec["gold_excerpt_bytes"] - 1):
            self.assert_failed(raw, "excerpt-limit")
        with (
            patch("worker.docx_scale.MAX_EXCERPT_BYTES", spec["gold_excerpt_bytes"]),
            patch("worker.docx_scale.MAX_UNITS", spec["gold_units"]),
        ):
            check_gold(raw, "small", extract_scale(raw))

    def test_member_nonregular_and_uncompressed_empty(self) -> None:
        data = parts(paragraph("body"))
        data["word/unused.xml"] = b""
        self.assert_failed(pack(data, False))
        stream = BytesIO()
        with ZipFile(stream, "w", ZIP_STORED) as zipped:
            for name, value in parts(paragraph("body")).items():
                zipped.writestr(name, value)
            info = ZipInfo("word/dir.xml")
            info.external_attr = 0o040755 << 16
            zipped.writestr(info, b"<x/>")
        self.assert_failed(stream.getvalue(), "unsafe-archive-entry")
