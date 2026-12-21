"""Opt-in scale witness, using generated-only inputs and separate fresh processes."""

import argparse
import hashlib
import json
import resource
import struct
import time
import xml.etree.ElementTree as ET
import zlib
from io import BytesIO
from pathlib import Path
from typing import Any, cast
from unittest.mock import patch
from zipfile import ZipFile

from tests.docx_scale_fixtures import SHAPES, fixture, gold
from tests.p1b_docx_fixtures import NS
from worker.docx_native import extract

V1_PROFILE = "docx-zip-xml-structural-v1"
PROFILE = "docx-zip-xml-structural-scale-v2"
AUTHORITY = Path(__file__).parent / "fixtures/docx-scale/authority.json"


def authority(case: str) -> dict[str, Any]:
    return cast(dict[str, Any], json.loads(AUTHORITY.read_text())[case])


def verify_identity(raw: bytes, case: str) -> dict[str, Any]:
    expected = authority(case)
    assert hashlib.sha256(raw).hexdigest() == expected["sha256"]
    assert len(raw) == expected["bytes"]
    return expected


def check_gold(raw: bytes, case: str, result: dict[str, object], baseline: bool = False) -> None:
    spec = verify_identity(raw, case)
    expected = gold(SHAPES[case])
    assert (
        hashlib.sha256(
            json.dumps(expected, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest()
        == spec["gold_sha256"]
    )
    assert len(expected) == spec["gold_units"]
    assert expected[-2][1] == spec["late_path"] and expected[-4][1] == spec["inner_path"]
    assert sum(e[-1].count("REPEAT-DOCX-142") for e in expected) == spec["repeat_occurrences"]
    assert sum(len(e[-1].encode()) for e in expected) == spec["gold_excerpt_bytes"]
    assert result["revision"] == spec["sha256"] and result["properties"] == []
    assert result["profile"] == (V1_PROFILE if baseline else PROFILE)
    if case == "overflow":
        assert result["outcome"] == "failed" and result["reasons"] == ["source-limit"]
        assert result["units"] == []
        return
    if baseline:
        assert case == "small"
        expected = [
            entry for entry in expected if not entry[-1].startswith(("INNER-142", "INNER-LEFT-142"))
        ]
    assert result["outcome"] == spec["expected_outcome"]
    reasons = [
        "furniture-placement-unqualified",
        "unsupported-package-content",
        "unsupported-paragraph-content",
    ]
    if baseline:
        reasons.insert(1, "unsupported-cell-content")
    assert result["reasons"] == reasons
    units = cast(list[dict[str, Any]], result["units"])
    assert len(units) == len(expected)
    with ZipFile(BytesIO(raw)) as archive:
        roots = {
            part: ET.fromstring(archive.read(part))
            for part in ("word/document.xml", "word/header1.xml")
        }
        for unit, (part, path, cell, label, excerpt) in zip(units, expected, strict=True):
            assert unit == {
                "id": part + ":" + ".".join(map(str, path)),
                "locator": {
                    "kind": "docx-structure",
                    "part": part,
                    "path": path,
                    "startChar": 0,
                    "endChar": len(excerpt),
                    "cellRange": cell,
                },
                "label": label,
                "excerpt": excerpt,
            }
            node = roots[part]
            for index in path:
                node = node[index]
            assert node.tag == f"{{{NS}}}p"
            # In this authored fixture each qualified paragraph has one text node.
            assert [text.text for text in node.iter(f"{{{NS}}}t")] == [excerpt]
    assert not any("MIXED-" in unit["excerpt"] for unit in units)


def check_png(raw: bytes, width: int, height: int) -> None:
    assert raw[:8] == b"\x89PNG\r\n\x1a\n"
    offset = 8
    chunks = []
    pixels = b""
    while offset < len(raw):
        length, kind = struct.unpack_from(">I4s", raw, offset)
        end = offset + 8 + length
        assert struct.unpack_from(">I", raw, end)[0] == zlib.crc32(raw[offset + 4 : end])
        data = raw[offset + 8 : end]
        if kind == b"IHDR":
            assert struct.unpack(">2I5B", data) == (width, height, 8, 2, 0, 0, 0)
        elif kind == b"IDAT":
            decoder = zlib.decompressobj()
            pixels = decoder.decompress(data, (3 * width + 1) * height + 1)
            assert decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail
        elif kind == b"IEND":
            assert length == 0
        chunks.append(kind)
        offset = end + 4
    assert chunks == [b"IHDR", b"IDAT", b"IEND"] and offset == len(raw)
    stride = 3 * width + 1
    assert len(pixels) == stride * height and pixels[::stride] == bytes(height)
    assert pixels[1:4] == b"\x23\x38\x50" and len(set(pixels[stride : stride * 11])) > 200


def check_jpeg(raw: bytes) -> None:
    # Independently inspect the complete baseline 8x8, one-component scan:
    # quantizer, one-symbol Huffman codes and the two zero entropy bits.
    offset = 2
    assert raw[:offset] == b"\xff\xd8"
    segments = {}
    while offset < len(raw):
        lead, marker, size = struct.unpack_from(">2BH", raw, offset)
        assert lead == 255 and size >= 2 and marker not in segments
        end = offset + size + 2
        segments[marker] = raw[offset + 4 : end]
        offset = end
        if marker == 0xDA:
            break
    assert list(segments) == [0xE0, 0xDB, 0xC0, 0xC4, 0xDA]
    assert segments[0xDB] == b"\x00" + bytes([1] * 64)
    assert segments[0xC0] == b"\x08\x00\x08\x00\x08\x01\x01\x11\x00"
    counts = b"\x01" + bytes(15)
    assert segments[0xC4] == b"\x00" + counts + b"\x00\x10" + counts + b"\x00"
    assert segments[0xDA] == b"\x01\x01\x00\x00\x3f\x00" and raw[offset:] == b"\x3f\xff\xd9"


def independent_inventory(raw: bytes, case: str) -> None:
    spec = authority(case)
    with ZipFile(BytesIO(raw)) as archive:
        entries = archive.infolist()
        xml = [i for i in entries if i.filename.endswith((".xml", ".rels"))]
        assert len(entries) == spec["entries"]
        assert sum(i.file_size for i in entries) == spec["expanded"]
        assert sum(i.file_size for i in xml) == spec["xml_bytes"]
        assert (
            sum(sum(1 for _ in ET.fromstring(archive.read(i)).iter()) for i in xml)
            == spec["xml_nodes"]
        )
        assert (
            sum(archive.getinfo(s).file_size for s in ("word/document.xml", "word/header1.xml"))
            == spec["retained_xml_bytes"]
        )
        assert sum(i.filename.startswith("word/media/") for i in entries) == spec["images"]
        shape = SHAPES[case]
        for number in range(1, shape.images + 1):
            check_png(archive.read(f"word/media/sensor{number}.png"), shape.width, shape.height)
        check_jpeg(archive.read("word/media/swatch.jpeg"))


def observed_scale(raw: bytes, spec: dict[str, Any]) -> tuple[dict[str, object], int, int]:
    from worker.docx_scale import extract_scale
    from worker.docx_scale_package import ScalePackage

    read = ScalePackage.read
    expanded = retained = binary = xml_bytes = nodes = 0

    def observe(reader: ScalePackage, name: str, retain: bool) -> bytearray:
        nonlocal binary, expanded
        data = read(reader, name, retain)
        expanded = reader.expanded
        if not retain:
            binary += len(data)
        return data

    parse = ScalePackage.xml

    def observe_xml(reader: ScalePackage, name: str) -> ET.Element:
        nonlocal retained, xml_bytes, nodes
        root = parse(reader, name)
        retained, xml_bytes, nodes = reader.retained_bytes, reader.xml_bytes, reader.nodes
        return root

    with (
        patch.object(ScalePackage, "read", observe),
        patch.object(ScalePackage, "xml", observe_xml),
    ):
        result = extract_scale(raw)
    if result["outcome"] == "failed":
        assert expanded == retained == xml_bytes == nodes == binary == 0
    else:
        assert (expanded, retained, xml_bytes, nodes, binary) == (
            spec["expanded"],
            spec["retained_xml_bytes"],
            spec["xml_bytes"],
            spec["xml_nodes"],
            0,
        )
    return result, retained, binary


def measure(path: Path, case: str, baseline: bool) -> None:
    raw = path.read_bytes()
    spec = verify_identity(raw, case)
    started, cpu = time.monotonic(), time.process_time()
    if baseline:
        result = extract(raw)
        retained_xml = spec["xml_bytes"]
        retained_binary = spec["expanded"] - spec["xml_bytes"]
    else:
        result, retained_xml, retained_binary = observed_scale(raw, spec)
    elapsed, processor = time.monotonic() - started, time.process_time() - cpu
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Capture producer RSS before independent oracle XML parsing and serialization.
    check_gold(raw, case, result, baseline)
    independent_inventory(raw, case)
    units = cast(list[dict[str, Any]], result["units"])
    print(
        json.dumps(
            {
                "case": case,
                "profile": result["profile"],
                "revision": result["revision"],
                "outcome": result["outcome"],
                "reasons": result["reasons"],
                "source_bytes": spec["bytes"],
                "entries": spec["entries"],
                "archive_expanded_bytes": spec["expanded"],
                "archive_xml_bytes": spec["xml_bytes"],
                "archive_xml_nodes": spec["xml_nodes"],
                "verified_expanded_bytes": spec["expanded"] if units else 0,
                "retained_xml_source_bytes": retained_xml,
                "retained_binary_bytes": retained_binary,
                "units": len(units),
                "excerpt_bytes": sum(len(unit["excerpt"].encode()) for unit in units),
                "serialized_result_bytes": len(
                    json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
                ),
                "wall_s": round(elapsed, 6),
                "cpu_s": round(processor, 6),
                "absolute_peak_rss_kib": rss,
            },
            ensure_ascii=False,
        )
    )


def corrupt_late_image(path: Path) -> None:
    from worker.docx_scale import extract_scale

    raw = path.read_bytes()
    verify_identity(raw, "large")
    with ZipFile(BytesIO(raw)) as archive:
        item = archive.getinfo("word/media/sensor9.png")
    name, extra = struct.unpack_from("<HH", raw, item.header_offset + 26)
    changed = bytearray(raw)
    offset = item.header_offset + 30 + name + extra + item.compress_size // 2
    changed[offset] ^= 1
    damaged = bytes(changed)
    result = extract_scale(damaged)
    assert result["revision"] == hashlib.sha256(damaged).hexdigest()
    assert result["outcome"] == "failed" and result["units"] == [] and result["properties"] == []
    assert result["reasons"] in (["archive-crc-or-size-mismatch"], ["malformed-archive"])
    print(
        json.dumps(
            {"bytes": len(damaged), "revision": result["revision"], "reasons": result["reasons"]}
        )
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("generate", "check", "baseline", "corrupt"))
    parser.add_argument("case", choices=SHAPES)
    parser.add_argument("scratch", type=Path)
    args = parser.parse_args()
    path = args.scratch / f"{args.case}.docx"
    if args.action == "baseline" and args.case != "small":
        parser.error("The frozen small case is the only v1-eligible baseline.")
    if args.action == "corrupt":
        if args.case != "large":
            parser.error("The late-member corruption control uses the frozen large case.")
        corrupt_late_image(path)
    elif args.action == "generate":
        raw = fixture(args.case)
        verify_identity(raw, args.case)
        with path.open("xb") as stream:
            stream.write(raw)
    else:
        measure(path, args.case, args.action == "baseline")


if __name__ == "__main__":
    main()
