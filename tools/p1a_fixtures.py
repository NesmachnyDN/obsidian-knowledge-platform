"""Generate only synthetic P1a Markdown fixtures; not product parsing or search."""

import hashlib
import json
from collections.abc import Iterator
from pathlib import Path
from typing import TypedDict, cast

FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "p1a"
SIZES = (100, 1_000, 10_000)


class Seed(TypedDict):
    source_id: str
    path: str
    scope: str
    utf8: str


def seeds() -> list[Seed]:
    return cast(list[Seed], json.loads((FIXTURES / "seed.json").read_text(encoding="utf-8")))


def background(index: int, phrases: list[str]) -> Seed:
    """Materialize the approved P0 background formula as actual Markdown bytes."""
    source_id = f"b{index:06d}"
    paragraphs: list[str] = []
    for section in range(1 + index % 3):
        count = 1 + (index * 17 + section * 11) % 25
        body = " ".join(
            phrases[(index * 7 + section * 3 + k * 5) % len(phrases)] for k in range(count)
        )
        if section == 0:
            body = f"BG-{index:06d} {body}"
        paragraphs.append(body)
    enabled = "true" if index % 2 == 0 else "false"
    header = f"---\nkind: note\nenabled: {enabled}\nversion: {index % 5}\ntags: [generated]\n---\n"
    return {
        "source_id": source_id,
        "path": f"{source_id}.md",
        "scope": "public" if index % 2 == 0 else "restricted",
        "utf8": header + "\n\n".join(paragraphs) + "\n",
    }


def records(size: int) -> Iterator[Seed]:
    if size not in SIZES:
        raise ValueError("unsupported synthetic corpus size")
    gold = seeds()
    yield from gold
    phrases = cast(list[str], json.loads((FIXTURES / "phrases.json").read_text(encoding="utf-8")))
    for index in range(size - len(gold)):
        yield background(index, phrases)


def materialize(root: Path, size: int) -> tuple[str, int]:
    """Write into a new empty directory only; return ordered manifest SHA-256 and bytes."""
    if size not in SIZES:
        raise ValueError("unsupported synthetic corpus size")
    root.mkdir()
    manifest = hashlib.sha256()
    total = 0
    for record in records(size):
        raw = record["utf8"].encode("utf-8")
        name = record["path"]
        if name != record["source_id"] + ".md" or Path(name).name != name:
            raise ValueError("unsafe fixture path")
        with (root / name).open("xb") as file:
            file.write(raw)
        digest = hashlib.sha256(raw).hexdigest()
        manifest.update(f"{name}\0{record['scope']}\0{digest}\n".encode())
        total += len(raw)
    return manifest.hexdigest(), total
