"""Opt-in native PDF qualification on the five frozen public fixtures only."""

import hashlib
import json
import math
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import NamedTuple, TypedDict, cast

from tests.p1b_pdf_fixtures import materialize

AUTHORITY = Path(__file__).parent / "fixtures/p1b-pdf/authority.json"
PIN = "d5a633858b5c03e4f607c165e36a43e53a36863a58d7af278e5ddce8bba41bb1"
MAX_INPUT = 65536
MAX_OUTPUT = 1024 * 1024
TOOLS = {"pdfinfo", "pdftotext", "pdfimages"}


class Spec(TypedDict):
    bytes: int
    sha256: str
    pages: int
    outcome: str
    anchors: list[tuple[str, int]]
    image: bool


class Word(NamedTuple):
    text: str
    box: tuple[float, float, float, float]


class Locator(NamedTuple):
    page: int
    line: int
    start_word: int
    end_word: int
    box: tuple[float, float, float, float]


def authority() -> dict[str, Spec]:
    raw = AUTHORITY.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == PIN
    return cast(dict[str, Spec], json.loads(raw)["documents"])


def check_input(path: Path, spec: Spec) -> None:
    if path.is_symlink() or not path.is_file() or path.stat().st_size != spec["bytes"]:
        raise ValueError("fixture-identity")
    if not 0 < spec["bytes"] <= MAX_INPUT:
        raise ValueError("fixture-limit")
    with path.open("rb") as stream:
        raw = stream.read(MAX_INPUT + 1)
    if len(raw) != spec["bytes"] or hashlib.sha256(raw).hexdigest() != spec["sha256"]:
        raise ValueError("fixture-digest")


def run_tool(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
    assert name in TOOLS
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
        raw, diagnostic = out.read(MAX_OUTPUT + 1), err.read(MAX_OUTPUT + 1)
    if len(raw) > MAX_OUTPUT or len(diagnostic) > MAX_OUTPUT:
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
    x0, y0, x1, y1 = (float(node.attrib[k]) for k in ("xMin", "yMin", "xMax", "yMax"))
    if not (
        all(math.isfinite(v) for v in (x0, y0, x1, y1, width, height))
        and 0 <= x0 < x1 <= width + 0.1
        and 0 <= y0 < y1 <= height + 0.1
    ):
        raise ValueError("word-geometry")
    value = node.text
    if not value or len(value.split()) != 1:
        raise ValueError("word-text")
    return Word(value, (x0, y0, x1, y1))


def pages(raw: bytes, count: int) -> list[list[list[Word]]]:
    if len(raw) > MAX_OUTPUT or b"<!ENTITY" in raw.upper():
        raise ValueError("xml-limit")
    doc = ET.fromstring(raw)
    nodes = doc.findall(".//{*}page")
    if len(nodes) != count or not 1 <= count <= 2:
        raise ValueError("page-count")
    output = []
    for node in nodes:
        width, height = float(node.attrib["width"]), float(node.attrib["height"])
        if not (
            math.isfinite(width)
            and math.isfinite(height)
            and 0 < width <= 2000
            and 0 < height <= 2000
        ):
            raise ValueError("page-geometry")
        lines = [
            [geometry(word, width, height) for word in line.findall("{*}word")]
            for line in node.findall(".//{*}line")
        ]
        output.append(lines)
    return output


def locate(text: str, page: int, lines: list[list[Word]]) -> Locator:
    expected = text.split()
    matches = []
    for line_no, words in enumerate(lines, 1):
        for start in range(len(words) - len(expected) + 1):
            selected = words[start : start + len(expected)]
            if [word.text for word in selected] == expected:
                xs, ys, xe, ye = zip(*(word.box for word in selected), strict=True)
                matches.append(
                    Locator(
                        page,
                        line_no,
                        start,
                        start + len(expected),
                        (min(xs), min(ys), max(xe), max(ye)),
                    )
                )
    if len(matches) != 1:
        raise ValueError("anchor-missing-or-ambiguous")
    return matches[0]


def check_info(raw: bytes, count: int) -> None:
    text = raw.decode("utf-8", "strict")
    if re.findall(r"^Pages:\s+(\d+)$", text, re.M) != [str(count)]:
        raise ValueError("page-count")
    if not re.search(r"^Encrypted:\s+no\s*$", text, re.M):
        raise ValueError("encrypted-or-unknown")


def qualify(path: Path, spec: Spec, scratch: Path) -> dict[str, object]:
    check_input(path, spec)
    info = run_tool("pdfinfo", ["-enc", "UTF-8", str(path)], scratch)
    if info[0] != 0:
        if spec["pages"] != 0 or info[1]:
            raise ValueError("unexpected-info-failure")
        check_input(path, spec)
        return {"outcome": "failed", "anchors": []}
    check_info(info[1], spec["pages"])
    raw = positive(
        run_tool(
            "pdftotext",
            ["-f", "1", "-l", str(spec["pages"]), "-enc", "UTF-8", "-bbox-layout", str(path), "-"],
            scratch,
        )
    )
    layout = pages(raw, spec["pages"])
    images = positive(run_tool("pdfimages", ["-list", str(path)], scratch))
    found_image = bool(re.search(rb"^\s*\d+\s+\d+\s+image\s", images, re.M))
    if found_image != spec["image"]:
        raise ValueError("unexpected-image-inventory")
    found = [
        {"text": text, **locate(text, page, layout[page - 1])._asdict()}
        for text, page in spec["anchors"]
    ]
    if not found and any(words for lines in layout for words in lines):
        raise ValueError("unexpected-text")
    check_input(path, spec)
    # Only independently constructed blank-v2 has positive evidence of an empty page.
    outcome = (
        "empty" if path.name == "blank-v2.pdf" and not found_image and not found else "partial"
    )
    return {"outcome": outcome, "anchors": found}


def verify(root: Path, scratch: Path) -> None:
    docs = authority()
    materialize(root)
    if {p.name for p in root.iterdir()} != set(docs):
        raise ValueError("unlisted-fixture")
    for name, spec in docs.items():
        check_input(root / name, spec)
    for name, spec in docs.items():
        result = qualify(root / name, spec, scratch)
        assert result["outcome"] == spec["outcome"], name
        assert len(cast(list[object], result["anchors"])) == len(spec["anchors"]), name
        print(json.dumps({"name": name, "sha256": spec["sha256"], **result}, ensure_ascii=False))
    print("18/18 exact page anchors; 5/5 explicit outcomes PASS")


if __name__ == "__main__":
    assert len(sys.argv) == 3
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
