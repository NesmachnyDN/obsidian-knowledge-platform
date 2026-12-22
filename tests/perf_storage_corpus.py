"""Generate disposable public originals and independent gold before extraction."""

import argparse
import hashlib
import json
from pathlib import Path
from shutil import rmtree
from tempfile import mkdtemp

from tests import docx_scale_fixtures as docx
from tests import pdf_scale_fixtures as pdf
from tools.p1a_fixtures import FIXTURES, background

MIB = 1024**2
# Counts, then a hard ceiling on serialized originals. Capacity is calibrated from bytes.
TIERS = {
    "smoke": (2, 1, 1, 1),
    "256m": (1100, 60, 48, 256),
    "1g": (4450, 243, 195, 1024),
    "representative": (9100, 500, 400, 2304),
}
LIMITS = {"md": MIB, "pdf": 64 * MIB, "docx": 32 * MIB}


def markdown(i: int, smoke: bool, phrases: list[str]) -> tuple[bytes, object]:
    text = background(i * 2, phrases)["utf8"]
    blocks = [text]
    size = len(text.encode())
    n = 0
    while size < (1200 if smoke else 28500 + i % 2000):
        line = f"\n## Review {i}.{n}\n\n{phrases[(i + n) % len(phrases)]}\n"
        blocks.append(line)
        size += len(line.encode())
        n += 1
    marker = f"MD-END-{i:05d}"
    blocks.append(f"\n{marker} Итог проверки\n")
    return "".join(blocks).encode(), {"term": marker, "properties": {"enabled": True}}


def original(kind: str, i: int, smoke: bool, phrases: list[str]) -> tuple[bytes, object]:
    if kind == "md":
        return markdown(i, smoke, phrases)
    if kind == "pdf":
        pages = 3 + i % 5
        raw = pdf.document(pages, 1, 48 if smoke else 960, 40 if smoke else 950 + i % 12, seed=i)
        return raw, [{"page": p, "text": pdf.marker(p, pages)} for p in range(1, pages + 1)]
    shape = docx.Shape(1, 48 if smoke else 760, 40 if smoke else 556 + i % 15, 12 + i % 21, 8)
    return docx.pack(docx.authored_parts(shape, seed=i)), docx.gold(shape)


def generate(directory: Path, tier: str) -> int:
    md, pdf_count, doc_count, ceiling = TIERS[tier]
    if md + pdf_count + doc_count > 10000 or pdf_count + doc_count > 1000:
        raise ValueError("fixture count limit")
    sources = directory / "sources"
    sources.mkdir(mode=0o700)
    phrases = json.loads((FIXTURES / "phrases.json").read_text(encoding="utf-8"))
    total = 0
    with (directory / "manifest.jsonl").open("x", encoding="utf-8") as manifest:
        for kind, count in (("md", md), ("pdf", pdf_count), ("docx", doc_count)):
            for i in range(count):
                raw, gold = original(kind, i, tier == "smoke", phrases)
                total += len(raw)
                if len(raw) > LIMITS[kind] or total > ceiling * MIB:
                    raise ValueError("fixture byte limit")
                name = f"sample-{i:05d}.{kind}"
                with (sources / name).open("xb") as source:
                    source.write(raw)
                row = dict(
                    path=name,
                    format=kind,
                    bytes=len(raw),
                    sha256=hashlib.sha256(raw).hexdigest(),
                    gold=gold,
                )
                manifest.write(json.dumps(row, ensure_ascii=False) + "\n")
    if tier == "representative" and total < 2048 * MIB:
        raise ValueError("representative byte floor")
    return total


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tier", choices=TIERS)
    args = parser.parse_args()
    # Advertise a fixture only after every original and the manifest have closed.
    fresh = Path(mkdtemp(prefix="okp-storage-corpus-", dir="/tmp"))
    try:
        total = generate(fresh, args.tier)
    except BaseException:
        rmtree(fresh)
        raise
    print(json.dumps({"directory": str(fresh), "originalBytes": total}))


if __name__ == "__main__":
    main()
