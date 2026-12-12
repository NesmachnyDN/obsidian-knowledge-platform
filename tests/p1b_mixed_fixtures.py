"""Public-only Markdown component of the predeclared mixed fixture corpus."""

import json
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import cast

from tools.p1a_fixtures import FIXTURES, SIZES, Seed, background, seeds


def public_records(size: int) -> Iterator[Seed]:
    if size not in SIZES:
        raise ValueError("unsupported mixed corpus size")
    yield from (row for row in seeds() if row["scope"] == "public")
    phrases = cast(list[str], json.loads((FIXTURES / "phrases.json").read_text(encoding="utf-8")))
    for index in range(size - 30):
        yield background(index * 2, phrases)


def materialize_markdown(root: Path, size: int) -> list[str]:
    root.mkdir()
    ids = []
    for row in public_records(size):
        with (root / row["path"]).open("xb") as file:
            file.write(row["utf8"].encode("utf-8"))
        ids.append(row["source_id"])
    return ids


if __name__ == "__main__":
    assert len(sys.argv) == 3
    print(json.dumps(materialize_markdown(Path(sys.argv[1]), int(sys.argv[2]))))
