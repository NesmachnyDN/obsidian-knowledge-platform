"""Opt-in actual-limit checks; negative containers include synthetic bomb probes."""

import argparse
import hashlib
import json
import random
from io import BytesIO
from typing import Any, cast
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from tests.docx_scale_fixtures import pack
from tests.p1b_docx_fixtures import NS, OFFICE, PKG, paragraph, parts
from worker.docx_scale import extract_scale

MiB = 1024 * 1024  # independent acceptance constants, not imported from the producer


def refuse(raw: bytes, reason: str) -> None:
    actual = extract_scale(raw)
    assert actual["revision"] == hashlib.sha256(raw).hexdigest()
    assert actual["outcome"] == "failed" and actual["units"] == [] and actual["properties"] == []
    assert actual["reasons"] == [reason], actual["reasons"]
    print(json.dumps({"bytes": len(raw), "reason": reason, "revision": actual["revision"]}))


def xml_bytes() -> None:
    data = parts(paragraph("early retained evidence"))
    data["word/unused.xml"] = b"<x>" + b"a" * (4 * MiB - 6) + b"</x>"
    refuse(pack(data, False), "xml-byte-limit")
    del data["word/unused.xml"]
    for i in range(4):
        data[f"word/unused{i}.xml"] = b"<x>" + b"a" * (3 * MiB - 7) + b"</x>"
    refuse(pack(data, False), "xml-byte-limit")


def xml_nodes() -> None:
    data = parts(paragraph("early retained evidence"))
    data["word/unused.xml"] = b"<x>" + b"<a/>" * 100000 + b"</x>"
    refuse(pack(data, False), "xml-limit")
    del data["word/unused.xml"]
    for i in range(3):
        data[f"word/unused{i}.xml"] = b"<x>" + b"<a/>" * 67000 + b"</x>"
    refuse(pack(data, False), "xml-limit")


def retained() -> None:
    data = parts(paragraph("early retained evidence"))
    for i in range(1, 4):
        data[f"word/header{i}.xml"] = (
            f'<w:hdr xmlns:w="{NS}">' + paragraph("a" * (3 * MiB - 300)) + "</w:hdr>"
        ).encode()
    refuse(pack(data, False), "retained-xml-limit")


def units() -> None:
    authored = [f"Unit {index:05d} строка" for index in range(8192)]
    body = "".join(paragraph(text) for text in authored)
    raw = pack(parts(body))
    actual = extract_scale(raw)
    evidence = cast(list[dict[str, Any]], actual["units"])
    assert actual["outcome"] == "complete" and len(evidence) == 8192
    for index, (unit, excerpt) in enumerate(zip(evidence, authored, strict=True)):
        assert unit["id"] == f"word/document.xml:0.{index}"
        assert unit["excerpt"] == excerpt and unit["locator"]["path"] == [0, index]
        assert unit["locator"]["endChar"] == len(excerpt)
    print(json.dumps({"bytes": len(raw), "units": len(evidence), "revision": actual["revision"]}))
    refuse(pack(parts(body + paragraph("one too many"))), "unit-limit")


def excerpts() -> None:
    # Two distinct referenced source paragraphs. Each XML part remains under 4 MiB.
    text = "я" * (MiB + MiB // 2)
    tail = "b" * MiB
    body = (
        paragraph(text) + f'<w:sectPr><w:headerReference xmlns:r="{OFFICE}" r:id="h"/></w:sectPr>'
    )
    data = parts(body)
    data["word/_rels/document.xml.rels"] = (
        f'<Relationships xmlns="{PKG}/relationships"><Relationship Id="h" Type="{OFFICE}/header" Target="header1.xml"/></Relationships>'.encode()
    )
    for suffix in ("", "b"):
        data["word/header1.xml"] = (
            f'<w:hdr xmlns:w="{NS}">{paragraph(tail + suffix)}</w:hdr>'.encode()
        )
        raw = pack(data, False)
        if suffix:
            refuse(raw, "excerpt-limit")
        else:
            actual = extract_scale(raw)
            evidence = cast(list[dict[str, Any]], actual["units"])
            assert actual["outcome"] == "partial" and len(evidence) == 2
            assert [u["excerpt"] for u in evidence] == [text, tail]
            assert [u["locator"]["endChar"] for u in evidence] == [len(text), len(tail)]
            assert sum(len(u["excerpt"].encode()) for u in evidence) == 4 * MiB
            print(
                json.dumps(
                    {"bytes": len(raw), "excerpt_bytes": 4 * MiB, "revision": actual["revision"]}
                )
            )


def archive_expansion() -> None:
    # Deliberately hostile compressed binary parts, not representative images.
    # The central-directory preflight fails before the inflated bytes are read.
    data = parts(paragraph("early retained evidence"))
    data["[Content_Types].xml"] = data["[Content_Types].xml"].replace(
        b"</Types>", b'<Default Extension="png" ContentType="image/png"/></Types>'
    )
    for size, count, reason in (
        (32 * MiB + 1, 1, "archive-member-limit"),
        (22 * MiB, 3, "archive-limit"),
    ):
        stream = BytesIO()
        with ZipFile(stream, "w", ZIP_DEFLATED) as zipped:
            for name, value in data.items():
                info = ZipInfo(name)
                info.compress_type = ZIP_DEFLATED
                zipped.writestr(info, value)
            for i in range(count):
                # Incompressible 8 KiB blocks, each repeated 16 times. This
                # independently tests member/aggregate ceilings below ratio 200.
                rng = random.Random(i)
                info = ZipInfo(f"word/media/bomb{i}.png")
                info.compress_type = ZIP_DEFLATED
                with zipped.open(info, "w") as member:
                    remaining = size
                    while remaining:
                        chunk = (rng.randbytes(8192) * 16)[:remaining]
                        member.write(chunk)
                        remaining -= len(chunk)
        raw = stream.getvalue()
        assert len(raw) < 32 * MiB
        with ZipFile(BytesIO(raw)) as zipped:
            assert all(i.file_size <= 200 * i.compress_size for i in zipped.infolist())
        refuse(raw, reason)


def entries() -> None:
    data = parts(paragraph("early retained evidence"))
    for i in range(1021):
        data[f"word/item{i}.xml"] = b"<x/>"
    raw = pack(data)
    actual = extract_scale(raw)
    assert actual["outcome"] == "partial" and len(cast(list[object], actual["units"])) == 1
    print(json.dumps({"bytes": len(raw), "entries": 1024, "revision": actual["revision"]}))
    data["word/overflow.xml"] = b"<x/>"
    refuse(pack(data), "archive-limit")
    stream = BytesIO()
    with ZipFile(stream, "w") as zipped:
        for name, value in parts(paragraph("early retained evidence")).items():
            info = ZipInfo(name)
            zipped.writestr(info, value)
        for i in range(9):
            info = ZipInfo(f"word/extra{i}.xml")
            info.comment = b"x" * 60000
            zipped.writestr(info, b"<x/>")
    refuse(stream.getvalue(), "archive-limit")


CASES = {
    function.__name__: function
    for function in (xml_bytes, xml_nodes, retained, units, excerpts, archive_expansion, entries)
}

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES)
    CASES[parser.parse_args().case]()
