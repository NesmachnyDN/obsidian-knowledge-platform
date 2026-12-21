"""Candidate bounded DOCX structural evidence adapter; not admitted to product runtime."""

import hashlib
import struct
import xml.etree.ElementTree as ET
import zlib
from collections.abc import Callable
from dataclasses import dataclass, field
from zipfile import BadZipFile

from worker.docx_package import MAIN, OFFICE, DocxError, W, package

R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PROFILE = "docx-zip-xml-structural-v1"
MAX_UNITS = 128


@dataclass
class Evidence:
    units: list[dict[str, object]] = field(default_factory=list)
    reasons: set[str] = field(default_factory=set)
    max_units: int = MAX_UNITS
    max_excerpt_bytes: int | None = None
    excerpt_bytes: int = 0
    nested_tables: bool = False

    def paragraph(
        self, node: ET.Element, part: str, path: list[int], cell: list[int] | None = None
    ) -> None:
        text, label, partial = paragraph_text(node)
        if partial:
            self.reasons.add("unsupported-paragraph-content")
            return
        if not text.strip():
            return
        if len(self.units) >= self.max_units:
            raise DocxError("unit-limit")
        if self.max_excerpt_bytes is not None:
            self.excerpt_bytes += len(text.encode("utf-8"))
            if self.excerpt_bytes > self.max_excerpt_bytes:
                raise DocxError("excerpt-limit")
        self.units.append(
            {
                "id": part + ":" + ".".join(map(str, path)),
                "locator": {
                    "kind": "docx-structure",
                    "part": part,
                    "path": path,
                    "startChar": 0,
                    "endChar": len(text),
                    "cellRange": cell,
                },
                "label": "furniture" if part != MAIN else label,
                "excerpt": text,
            }
        )


def paragraph_label(node: ET.Element) -> str:
    style = node.find(W + "pPr/" + W + "pStyle")
    name = style.get(W + "val", "") if style is not None else ""
    if name in {f"Heading{i}" for i in range(1, 10)}:
        return "heading"
    if (
        name.startswith(("ListBullet", "ListNumber"))
        or node.find(W + "pPr/" + W + "numPr") is not None
    ):
        return "list_item"
    return "text"


def has_mixed_text(node: ET.Element) -> bool:
    # Element-only containers may contain XML formatting whitespace, not text.
    return any(
        (text or "").strip(" \t\r\n") for text in (node.text, *(child.tail for child in node))
    )


def run_text(node: ET.Element) -> tuple[str, bool]:
    pieces = []
    partial = has_mixed_text(node)
    for child in node:
        match child.tag:
            case tag if tag == W + "t":
                pieces.append(child.text or "")
                partial |= bool(len(child))
            case tag if tag in (W + "tab", W + "br"):
                pieces.append("\t" if tag == W + "tab" else "\n")
                partial |= bool(len(child)) or has_mixed_text(child)
                if tag == W + "br":
                    partial |= child.get(W + "type", "textWrapping") not in ("textWrapping", "page")
            case tag if tag == W + "rPr":
                continue
            case _:
                partial = True
    return "".join(pieces), partial


def paragraph_text(node: ET.Element) -> tuple[str, str, bool]:
    pieces = []
    partial = has_mixed_text(node)
    for child in node:
        if child.tag == W + "r":
            text, missed = run_text(child)
            pieces.append(text)
            partial |= missed
        elif child.tag != W + "pPr":
            partial = True
    return "".join(pieces), paragraph_label(node), partial


def cell_span(node: ET.Element) -> int:
    if node.find(W + "tcPr/" + W + "vMerge") is not None:
        raise ValueError("unsupported-vertical-merge")
    if node.find(W + "tcPr/" + W + "hMerge") is not None:
        raise ValueError("unsupported-legacy-merge")
    spans = node.findall(W + "tcPr/" + W + "gridSpan")
    if len(node.findall(W + "tcPr")) > 1 or len(spans) > 1:
        raise ValueError("ambiguous-cell-properties")
    count = int(spans[0].get(W + "val", "")) if spans else 1
    if not 1 <= count <= 128:
        raise ValueError("invalid-grid-span")
    return count


def row_cells(row: ET.Element, width: int) -> list[tuple[int, ET.Element, int, int]]:
    if any(row.find(W + "trPr/" + W + name) is not None for name in ("gridBefore", "gridAfter")):
        raise ValueError("unsupported-grid-offset")
    result = []
    col = 0
    for i, cell in enumerate(row):
        if cell.tag == W + "trPr":
            continue
        if cell.tag != W + "tc":
            raise ValueError("unsupported-row-content")
        end = col + cell_span(cell)
        result.append((i, cell, col, end))
        col = end
    if col != width:
        raise ValueError("invalid-grid-width")
    return result


def table_cells(table: ET.Element) -> list[tuple[list[int], ET.Element, list[int]]]:
    grids = table.findall(W + "tblGrid")
    if len(grids) != 1 or any(col.tag != W + "gridCol" or len(col) for col in grids[0]):
        raise ValueError("invalid-grid-columns")
    width = len(grids[0])
    if not 1 <= width <= 128:
        raise ValueError("unsupported-grid")
    result = []
    row = 0
    for i, child in enumerate(table):
        if child.tag in (W + "tblPr", W + "tblGrid"):
            continue
        if child.tag != W + "tr":
            raise ValueError("unsupported-table-content")
        for j, cell, start, end in row_cells(child, width):
            result.append(([i, j], cell, [row, row + 1, start, end]))
        row += 1
    return result


def table_text(out: Evidence, table: ET.Element, part: str, path: list[int]) -> None:
    try:
        cells = table_cells(table)
    except ValueError:
        out.reasons.add("unsupported-table-structure")
        return
    for indices, cell, bounds in cells:
        for i, child in enumerate(cell):
            if child.tag == W + "p":
                out.paragraph(child, part, [*path, *indices, i], bounds)
            elif child.tag == W + "tbl" and out.nested_tables:
                table_text(out, child, part, [*path, *indices, i])
            elif child.tag != W + "tcPr":
                out.reasons.add("unsupported-cell-content")


def blocks(out: Evidence, parent: ET.Element, part: str, path: list[int]) -> None:
    for i, child in enumerate(parent):
        if child.tag == W + "p":
            out.paragraph(child, part, [*path, i])
        elif child.tag == W + "tbl":
            table_text(out, child, part, [*path, i])
        elif child.tag != W + "sectPr":
            out.reasons.add("unsupported-block-content")


def section_references(doc: ET.Element) -> list[ET.Element]:
    body = doc.find(W + "body")
    if body is None:
        return []
    result: list[ET.Element] = []
    for block in body:
        sections = (
            [block] if block.tag == W + "sectPr" else block.findall(W + "pPr/" + W + "sectPr")
        )
        for section in sections:
            result.extend(section)
    return result


def furniture(out: Evidence, xml: dict[str, ET.Element], rels: dict[str, tuple[str, str]]) -> None:
    seen: set[str] = set()
    for element in section_references(xml[MAIN]):
        if element.tag not in (W + "headerReference", W + "footerReference"):
            continue
        label = "header" if element.tag == W + "headerReference" else "footer"
        kind, part = rels[element.attrib[R + "id"]]
        root = xml[part]
        if kind != OFFICE + label or root.tag != W + ("hdr" if label == "header" else "ftr"):
            raise DocxError("invalid-furniture-reference")
        out.reasons.add("furniture-placement-unqualified")
        if part not in seen:
            blocks(out, root, part, [])
            seen.add(part)
    if any(root.tag in (W + "hdr", W + "ftr") and name not in seen for name, root in xml.items()):
        out.reasons.add("unreferenced-furniture")


def extract(raw: bytes) -> dict[str, object]:
    return _extract_profile(raw, PROFILE, package, Evidence())


def _extract_profile(
    raw: bytes,
    profile: str,
    admit: Callable[[bytes], tuple[dict[str, ET.Element], dict[str, tuple[str, str]], bool]],
    out: Evidence,
    detailed: bool = False,
) -> dict[str, object]:
    result: dict[str, object] = {
        "revision": hashlib.sha256(raw).hexdigest(),
        "profile": profile,
        "properties": [],
        "units": [],
        "outcome": "failed",
        "reasons": ["invalid-or-unsafe-docx"],
    }
    try:
        xml, rels, unknown = admit(raw)
        doc = xml[MAIN]
        bodies = [(i, child) for i, child in enumerate(doc) if child.tag == W + "body"]
        if doc.tag != W + "document" or len(bodies) != 1:
            raise DocxError("invalid-document")
        i, body = bodies[0]
        if unknown or len(doc) != 1:
            out.reasons.add("unsupported-package-content")
        blocks(out, body, MAIN, [i])
        furniture(out, xml, rels)
    except (
        ValueError,
        KeyError,
        OSError,
        RuntimeError,
        EOFError,
        OverflowError,
        struct.error,
        BadZipFile,
        ET.ParseError,
        zlib.error,
    ) as error:
        if detailed:
            result["reasons"] = [refusal_reason(error)]
        return result
    if not out.units:
        out.reasons.add("empty-content-unverified")
    result.update(
        outcome="partial" if out.reasons else "complete",
        reasons=sorted(out.reasons),
        units=out.units,
    )
    return result


def refusal_reason(error: Exception) -> str:
    if isinstance(error, DocxError):
        return str(error)
    if isinstance(error, ET.ParseError):
        return "malformed-xml"
    if isinstance(error, UnicodeError):
        return "invalid-encoding"
    if isinstance(error, (BadZipFile, struct.error, EOFError, zlib.error)):
        return "malformed-archive"
    if isinstance(error, KeyError):
        return "missing-package-reference"
    return "invalid-or-unsafe-docx"
