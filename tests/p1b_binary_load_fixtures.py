"""Distinct scalable synthetic binary load inputs; never invoke an extractor."""

import hashlib
from collections.abc import Iterator
from itertools import islice
from pathlib import Path

from tests.p1b_docx_fixtures import archive, paragraph, parts
from tests.p1b_mixed_fixtures import public_records
from tests.p1b_pdf_fixtures import pdf
from tools.p1a_fixtures import SIZES


def pdf_document(index: int) -> bytes:
    page_count = 1 + index % 2
    pages = []
    for page in range(page_count):
        lines = [
            f"Record {index} section {page + 1} line {line + 1} synthetic control evidence"
            for line in range(4 + 5 * (index % 4))
        ]
        if page == page_count - 1:
            lines.insert(0, f"LOAD-PDF-{index:06d}")
        pages.append(
            b" ".join(
                f"BT /F1 11 Tf 1 0 0 1 50 {780 - 32 * n} Tm ({line}) Tj ET".encode("ascii")
                for n, line in enumerate(lines)
            )
        )
    return pdf(tuple(pages))


def docx_document(index: int) -> bytes:
    body = paragraph(f"Синтетический контроль {index}", "Heading1")
    body += "".join(
        paragraph(f"Контроль {n + 1}. Public synthetic evidence {index}.", "ListBullet")
        for n in range(2 + 3 * (index % 4))
    )
    body += (
        '<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
        '<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>'
        + paragraph(f"LOAD-DOCX-{index:06d}")
        + "</w:tc></w:tr></w:tbl>"
    )
    return archive(parts(body))


def load_records(size: int) -> Iterator[tuple[str, bytes]]:
    if size not in SIZES:
        raise ValueError("unsupported binary load size")
    for row in islice(public_records(size), size * 9 // 10):
        yield row["path"], row["utf8"].encode("utf-8")
    for index in range(size // 20):
        yield f"load-pdf-{index:06d}.pdf", pdf_document(index)
        yield f"load-docx-{index:06d}.docx", docx_document(index)


def materialize_load(root: Path, size: int) -> None:
    if size not in SIZES:
        raise ValueError("unsupported binary load size")
    root.mkdir()
    for name, raw in load_records(size):
        with (root / name).open("xb") as file:
            file.write(raw)


def load_manifest(root: Path) -> dict[str, int | str]:
    digest = hashlib.sha256()
    counts = {"md": 0, "pdf": 0, "docx": 0}
    count_bytes = 0
    for path in sorted(root.iterdir()):
        raw = path.read_bytes()
        counts[path.suffix[1:]] += 1
        count_bytes += len(raw)
        digest.update(f"{path.name}\0public\0{hashlib.sha256(raw).hexdigest()}\n".encode())
    return {"sha256": digest.hexdigest(), "bytes": count_bytes, **counts}
