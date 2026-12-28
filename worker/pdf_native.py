"""Bounded native-text PDF adapter. Call only in the qualified isolated worker."""

import hashlib
import math
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

MAX_INPUT = 65536
MAX_OUTPUT = 1024 * 1024
MAX_UNITS = 128
TOOLS = {"pdfinfo", "pdftotext", "pdfimages"}
PROFILE = "pdf-poppler-24.02.0-noble.11-native-lines-v1"
Executor = Callable[[str, list[str], Path], tuple[int, bytes]]


class Word(NamedTuple):
    text: str
    box: tuple[float, float, float, float]


class Layout(NamedTuple):
    pages: list[list[list[Word]]]
    image: bool


def run_tool(
    name: str, args: list[str], scratch: Path, *, max_output: int = MAX_OUTPUT
) -> tuple[int, bytes]:
    if name not in TOOLS:
        raise ValueError("tool-not-admitted")
    with (
        tempfile.TemporaryFile(dir=scratch) as out,
        tempfile.TemporaryFile(dir=scratch) as err,
    ):
        result = subprocess.run(
            ["/usr/bin/" + name, *args],
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=err,
            timeout=5,
            check=False,
        )
        out.seek(0)
        err.seek(0)
        raw, diagnostic = out.read(max_output + 1), err.read(max_output + 1)
    if len(raw) > max_output or len(diagnostic) > max_output:
        raise ValueError("tool-output-limit")
    if result.returncode:
        return result.returncode, b""
    if diagnostic:
        raise ValueError("tool-warning")
    return 0, raw


def positive(raw: tuple[int, bytes]) -> bytes:
    if raw[0] != 0:
        raise ValueError("tool-failed")
    return raw[1]


def geometry(node: ET.Element, width: float, height: float) -> Word:
    try:
        x0, y0, x1, y1 = (float(node.attrib[k]) for k in ("xMin", "yMin", "xMax", "yMax"))
    except (KeyError, ValueError) as error:
        raise ValueError("word-geometry") from error
    if not (
        all(math.isfinite(v) for v in (x0, y0, x1, y1, width, height))
        and 0 <= x0 < x1 <= min(width + 0.1, 2000)
        and 0 <= y0 < y1 <= min(height + 0.1, 2000)
    ):
        raise ValueError("word-geometry")
    value = node.text
    if not value or len(value.split()) != 1:
        raise ValueError("word-text")
    return Word(value, (x0, y0, x1, y1))


def parse_xml(raw: bytes, max_output: int) -> ET.Element:
    if len(raw) > max_output:
        raise ValueError("xml-limit")
    text = raw.decode("utf-8", "strict")
    if "<!ENTITY" in text.upper() or re.search(r"<!DOCTYPE[^>]*\[", text, re.I):
        raise ValueError("xml-limit")
    return ET.fromstring(text)


def page_geometry(node: ET.Element) -> tuple[float, float]:
    try:
        width, height = float(node.attrib["width"]), float(node.attrib["height"])
    except (KeyError, ValueError) as error:
        raise ValueError("page-geometry") from error
    if not (
        math.isfinite(width) and math.isfinite(height) and 0 < width <= 2000 and 0 < height <= 2000
    ):
        raise ValueError("page-geometry")
    return width, height


def pages(raw: bytes, count: int) -> list[list[list[Word]]]:
    doc = parse_xml(raw, MAX_OUTPUT)
    nodes = doc.findall(".//{*}page")
    if len(nodes) != count or not 1 <= count <= 2:
        raise ValueError("page-count")
    output = []
    for node in nodes:
        width, height = page_geometry(node)
        lines = [
            [geometry(word, width, height) for word in line.findall("{*}word")]
            for line in node.findall(".//{*}line")
        ]
        output.append(lines)
    return output


def page_count(raw: bytes, max_pages: int = 2) -> int:
    text = raw.decode("utf-8", "strict")
    counts = re.findall(r"^Pages:\s+(\d+)$", text, re.M)
    if len(counts) != 1 or not 1 <= int(counts[0]) <= max_pages:
        raise ValueError("page-count")
    if not re.search(r"^Encrypted:\s+no\s*$", text, re.M):
        raise ValueError("encrypted-or-unknown")
    return int(counts[0])


def read_layout(path: Path, scratch: Path, execute: Executor) -> Layout:
    count = page_count(positive(execute("pdfinfo", ["-enc", "UTF-8", str(path)], scratch)))
    raw = positive(
        execute(
            "pdftotext",
            ["-f", "1", "-l", str(count), "-enc", "UTF-8", "-bbox-layout", str(path), "-"],
            scratch,
        )
    )
    layout = pages(raw, count)
    images = positive(execute("pdfimages", ["-list", str(path)], scratch))
    found_image = bool(re.search(rb"^\s*\d+\s+\d+\s+image\s", images, re.M))
    return Layout(layout, found_image)


def line_unit(page: int, line: int, words: list[Word]) -> dict[str, object]:
    xs, ys, xe, ye = zip(*(word.box for word in words), strict=True)
    return {
        "id": f"p{page}l{line}",
        "locator": {
            "kind": "pdf-page",
            "page": page,
            "line": line,
            "startWord": 0,
            "endWord": len(words),
            "box": [min(xs), min(ys), max(xe), max(ye)],
        },
        "excerpt": " ".join(word.text for word in words),
    }


def units(layout: Layout) -> list[dict[str, object]]:
    result: list[dict[str, object]] = []
    for page, lines in enumerate(layout.pages, 1):
        for line, words in enumerate(lines, 1):
            if not words:
                continue
            if len(result) >= MAX_UNITS or line > MAX_INPUT or len(words) > MAX_INPUT:
                raise ValueError("unit-limit")
            result.append(line_unit(page, line, words))
    return result


def extract(raw: bytes, scratch: Path, execute: Executor) -> dict[str, object]:
    """The executor and scratch parent are trusted worker coordinates, not request fields."""
    revision = hashlib.sha256(raw).hexdigest()
    result: dict[str, object] = {
        "revision": revision,
        "profile": PROFILE,
        "properties": [],
        "units": [],
        "outcome": "failed",
        "reason": "source-limit",
    }
    if not 0 < len(raw) <= MAX_INPUT:
        return result
    try:
        with tempfile.TemporaryDirectory(prefix="okp-pdf-", dir=scratch) as root:
            path = Path(root) / "source.pdf"
            path.write_bytes(raw)
            layout = read_layout(path, Path(root), execute)
            evidence = units(layout)
            if path.is_symlink() or not path.is_file():
                raise ValueError("source-changed")
            with path.open("rb") as stream:
                if stream.read(MAX_INPUT + 1) != raw:
                    raise ValueError("source-changed")
    except (OSError, ValueError, KeyError, ET.ParseError, subprocess.TimeoutExpired):
        result["reason"] = "native-extraction-failed"
        return result
    reason = (
        "native-text-only"
        if evidence
        else "image-without-native-text"
        if layout.image
        else "no-native-text-unverified"
    )
    result.update(outcome="partial", reason=reason, units=evidence)
    return result
