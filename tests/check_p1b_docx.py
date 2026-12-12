"""Frozen synthetic DOCX evidence oracle; no extraction-derived expectations."""

import hashlib
import json
from pathlib import Path
from typing import Any

from worker.docx_native import extract
from worker.docx_package import MAIN, package

AUTHORITY = Path(__file__).parent / "fixtures/p1b-docx/authority.json"


def authority() -> dict[str, Any]:
    value: dict[str, Any] = json.loads(AUTHORITY.read_text(encoding="utf-8"))
    docs = value["documents"]
    if not isinstance(docs, dict):
        raise ValueError("invalid-authority")
    return docs


def check(raw: bytes, spec: dict[str, Any]) -> tuple[int, int]:
    if (len(raw), hashlib.sha256(raw).hexdigest()) != (spec["bytes"], spec["sha256"]):
        raise ValueError("fixture-identity")
    result = extract(raw)
    if result["outcome"] != spec["outcome"] or result["revision"] != spec["sha256"]:
        raise ValueError("outcome-or-revision")
    units = result["units"]
    if not isinstance(units, list):
        raise ValueError("evidence-shape")
    body = [u for u in units if u["locator"]["part"] == MAIN]
    furniture = [u for u in units if u["locator"]["part"] != MAIN]
    if [[u["excerpt"], u["label"]] for u in body] != spec["body"]:
        raise ValueError("body-order-or-label")
    if [u["excerpt"] for u in furniture] != spec["furniture"]:
        raise ValueError("furniture")
    cells = [
        [u["excerpt"], *u["locator"]["cellRange"]]
        for u in body
        if u["locator"]["cellRange"] is not None
    ]
    if cells != spec["cells"]:
        raise ValueError("cell-ranges")
    if "paths" in spec and [u["locator"]["path"] for u in body] != spec["paths"]:
        raise ValueError("structural-path")
    if len({u["id"] for u in units}) != len(units):
        raise ValueError("duplicate-identity")
    resolve(raw, units)
    structure = (
        1 + len(cells) + len(furniture) + sum(u["label"] in ("heading", "list_item") for u in body)
    )
    return len(units), structure


def resolve(raw: bytes, units: list[dict[str, Any]]) -> None:
    # Resolve each physical path against the original package, independently of
    # adapter traversal. Gold fixtures contain one text run per evidence paragraph.
    xml, _, _ = package(raw)
    for unit in units:
        loc = unit["locator"]
        node = xml[loc["part"]]
        for index in loc["path"]:
            node = node[index]
        if not node.tag.endswith("}p"):
            raise ValueError("not-original-paragraph")
        original = "".join(t.text or "" for t in node.iter() if t.tag.endswith("}t"))
        if original[loc["startChar"] : loc["endChar"]] != unit["excerpt"]:
            raise ValueError("original-text-range")


def native_inventory() -> None:
    paths = {
        line.split()[-1]
        for line in Path("/proc/self/maps").read_text().splitlines()
        if line.split()[-1].startswith("/")
        and (".so" in line.split()[-1] or "python3.12" in line.split()[-1])
    }
    expected = {
        line.split(maxsplit=1)[1]
        for line in Path("/opt/docx-native.sha256").read_text().splitlines()
    }
    if paths != expected:
        raise ValueError("unqualified-native-closure")


def main() -> None:
    import resource
    import sys

    from tests.p1b_docx_fixtures import nested

    native_inventory()
    if sys.argv[1:] == ["nested-v2.docx"]:
        name, raw = "nested-v2.docx", nested()
    elif sys.argv[1:] == ["policy.docx"]:
        name = "policy.docx"
        with Path("/input/policy.docx").open("rb") as stream:
            raw = stream.read(65537)
    else:
        raise ValueError("fixture-not-admitted")
    text, structure = check(raw, authority()[name])
    native_inventory()
    usage = resource.getrusage(resource.RUSAGE_SELF)
    print(f"{name}: {text}/{text} original text, {structure}/{structure} structural checks")
    print(
        f"Process CPU seconds={usage.ru_utime + usage.ru_stime:.3f}; peak RSS KiB={usage.ru_maxrss}"
    )


if __name__ == "__main__":
    main()
