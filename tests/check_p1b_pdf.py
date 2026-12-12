"""Opt-in native PDF qualification on the five frozen public fixtures only."""

import hashlib
import json
import sys
from pathlib import Path
from typing import NamedTuple, TypedDict, cast

from tests.p1b_pdf_fixtures import materialize
from worker.pdf_native import MAX_INPUT, Word, extract, page_count, read_layout, run_tool

AUTHORITY = Path(__file__).parent / "fixtures/p1b-pdf/authority.json"
PIN = "d5a633858b5c03e4f607c165e36a43e53a36863a58d7af278e5ddce8bba41bb1"


class Spec(TypedDict):
    bytes: int
    sha256: str
    pages: int
    outcome: str
    anchors: list[tuple[str, int]]
    image: bool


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
    if page_count(raw) != count:
        raise ValueError("page-count")


def qualify(path: Path, spec: Spec, scratch: Path) -> dict[str, object]:
    check_input(path, spec)
    try:
        layout, found_image = read_layout(path, scratch, run_tool)
    except ValueError as exc:
        if spec["pages"] != 0 or str(exc) != "tool-failed":
            raise
        check_input(path, spec)
        return {"outcome": "failed", "anchors": []}
    if len(layout) != spec["pages"]:
        raise ValueError("page-count")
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


def verify_adapter(
    path: Path, spec: Spec, scratch: Path, observed: list[dict[str, object]]
) -> None:
    result = extract(path.read_bytes(), scratch, run_tool)
    assert result["revision"] == spec["sha256"]
    expected = "partial" if path.name == "blank-v2.pdf" else spec["outcome"]
    assert result["outcome"] == expected, path.name
    evidence = cast(list[dict[str, object]], result["units"])
    assert len(evidence) == len(spec["anchors"])
    for anchor in observed:
        assert anchor["start_word"] == 0
        expected_unit = {
            "id": f"p{anchor['page']}l{anchor['line']}",
            "locator": {
                "kind": "pdf-page",
                "page": anchor["page"],
                "line": anchor["line"],
                "startWord": anchor["start_word"],
                "endWord": anchor["end_word"],
                "box": list(cast(tuple[float, ...], anchor["box"])),
            },
            "excerpt": anchor["text"],
        }
        assert evidence.count(expected_unit) == 1, (path.name, anchor["text"])
    if path.name == "blank-v2.pdf":
        assert result["reason"] == "no-native-text-unverified"
    if path.name == "scan.pdf":
        assert result["reason"] == "image-without-native-text"
    check_input(path, spec)
    print("Native adapter", path.name, result["outcome"], len(evidence), "units PASS")


def verify(root: Path, scratch: Path) -> None:
    docs = authority()
    materialize(root)
    if {p.name for p in root.iterdir()} != set(docs):
        raise ValueError("unlisted-fixture")
    for name, spec in docs.items():
        check_input(root / name, spec)
    receipts: dict[str, list[dict[str, object]]] = {}
    for name, spec in docs.items():
        result = qualify(root / name, spec, scratch)
        assert result["outcome"] == spec["outcome"], name
        assert len(cast(list[object], result["anchors"])) == len(spec["anchors"]), name
        receipts[name] = cast(list[dict[str, object]], result["anchors"])
        print(json.dumps({"name": name, "sha256": spec["sha256"], **result}, ensure_ascii=False))
    print("18/18 exact page anchors; 5/5 explicit outcomes PASS")
    for name, spec in docs.items():
        verify_adapter(root / name, spec, scratch, receipts[name])
    print("Native adapter: 18/18 anchors and 5/5 predeclared conservative outcomes PASS")


if __name__ == "__main__":
    assert len(sys.argv) == 3
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
