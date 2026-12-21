"""Opt-in native scale witness. Run only with generated files in isolated scratch."""

import argparse
import hashlib
import json
import os
import resource
import socket
import subprocess
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any, cast

from tests.p1b_pdf_fixtures import fixtures, pdf
from tests.pdf_scale_fixtures import BODY_LINES, document, image_only
from worker import pdf_batched as adapter

CASES = (
    "1",
    "8",
    "9",
    "30",
    "300",
    "1000",
    "large",
    "columns",
    "blank",
    "image",
    "malformed",
    "unsupported",
    "encrypted",
    "1001",
    "geometry",
)
ROOT = Path("/scratch")


def generate(case: str, path: Path) -> None:
    if case.isdigit():
        raw = document(int(case))
    elif case == "large":
        raw = document(30, 11, 1680, 1200)
    elif case in ("columns", "blank"):
        raw = fixtures()[f"{case}-v2.pdf"]
    elif case == "image":
        raw = image_only()
    elif case == "geometry":
        raw = pdf((b"BT /F1 12 Tf 1 0 0 1 50 740 Tm (outlier) Tj ET",), page_width=2001)
    elif case == "encrypted":
        base = ROOT / "encryption-input.pdf"
        base.write_bytes(pdf((b"",)))
        subprocess.run(
            [
                "/usr/bin/gs",
                "-q",
                "-dBATCH",
                "-dNOPAUSE",
                "-sDEVICE=pdfwrite",
                "-dCompatibilityLevel=1.4",
                "-sOwnerPassword=synthetic-owner",
                "-sUserPassword=synthetic-user",
                "-dEncryptionR=3",
                "-dKeyLength=128",
                f"-sOutputFile={path}",
                str(base),
            ],
            check=True,
            timeout=5,
        )
        base.unlink()
        return
    else:
        raw = b"%PDF-1.4\ninvalid cross-reference" if case == "malformed" else b"Not a PDF\n"
    path.write_bytes(raw)


def expected_marker(page: int, count: int) -> str:
    repeated = " REPEAT-42" if page == 1 or page == count else ""
    late = " LATE-99" if page == count else ""
    return f"PAGE-{page:04d}{repeated}{late}"


def check_scale_batch(batch: adapter.PdfBatch, count: int) -> int:
    expected = [
        (page, line, text)
        for page in range(batch.first_page, batch.last_page + 1)
        for line, text in enumerate((expected_marker(page, count), *BODY_LINES), 1)
    ]
    assert len(batch.units) == len(expected)
    for unit, (page, line, text) in zip(batch.units, expected, strict=True):
        assert unit["id"] == f"p{page}l{line}" and unit["excerpt"] == text
        locator = cast(dict[str, Any], unit["locator"])
        assert locator["kind"] == "pdf-page" and locator["page"] == page and locator["line"] == line
        assert locator["startWord"] == 0 and locator["endWord"] == len(text.split())
        x0, y0, x1, y1 = locator["box"]
        offset = 24 * (line - 1)
        assert abs(x0 - 50) <= 0.1 and 92 + offset <= y0 <= 96 + offset
        assert 103 + offset <= y1 <= 106 + offset and x0 < x1 <= 595
    return len(expected)


def check_small_batch(batch: adapter.PdfBatch, case: str) -> int:
    expected = (
        {
            "COLUMN-LEFT-1": (1, 50),
            "Left column evidence": (1, 50),
            "COLUMN-RIGHT-1": (1, 320),
            "Right column evidence": (1, 320),
            "PAGE-TWO-42": (2, 50),
        }
        if case == "columns"
        else {}
    )
    assert len(batch.units) == len(expected)
    for unit in batch.units:
        page, x = expected.pop(str(unit["excerpt"]))
        locator = cast(dict[str, Any], unit["locator"])
        assert locator["page"] == page and abs(locator["box"][0] - x) <= 0.1
        assert unit["id"] == f"p{page}l{locator['line']}"
        assert locator["startWord"] == 0 and locator["endWord"] == len(str(unit["excerpt"]).split())
    assert not expected
    return len(batch.units)


def measure(case: str, path: Path) -> None:
    expected_count = int(case) if case.isdigit() else 30 if case == "large" else 0
    output_total = output_peak = calls = matched = pages = 0

    def execute(name: str, args: list[str], scratch: Path) -> tuple[int, bytes]:
        nonlocal output_total, output_peak, calls
        result = adapter.run_batched_tool(name, args, scratch)
        calls += 1
        output_total += len(result[1])
        output_peak = max(output_peak, len(result[1]))
        return result

    with path.open("rb") as source:
        revision = hashlib.file_digest(source, "sha256").hexdigest()
    started = time.monotonic()
    terminal = None
    with path.open("rb") as source:
        for event in adapter.produce(source, revision, ROOT, execute, lambda: False):
            assert terminal is None
            assert event.revision == revision and event.profile == adapter.PROFILE
            if isinstance(event, adapter.PdfBatch):
                assert event.first_page == pages + 1 and 1 <= event.last_page - pages <= 8
                if expected_count:
                    assert event.last_page == min(pages + 8, expected_count)
                pages = event.last_page
                matched += (
                    check_scale_batch(event, expected_count)
                    if expected_count
                    else check_small_batch(event, case)
                )
            else:
                terminal = event
    assert terminal is not None
    usage, children = (
        resource.getrusage(resource.RUSAGE_SELF),
        resource.getrusage(resource.RUSAGE_CHILDREN),
    )
    print(
        json.dumps(
            {
                "case": case,
                "input_bytes": path.stat().st_size,
                "matched": matched,
                "calls": calls,
                "output_total": output_total,
                "output_peak": output_peak,
                "wall_s": round(time.monotonic() - started, 3),
                "cpu_self_s": round(usage.ru_utime + usage.ru_stime, 3),
                "cpu_children_s": round(children.ru_utime + children.ru_stime, 3),
                "self_peak_rss_kib": usage.ru_maxrss,
                "max_child_rss_kib": children.ru_maxrss,
                **asdict(terminal),
            }
        ),
        flush=True,
    )
    assert terminal.revision == revision
    if case in ("malformed", "unsupported", "encrypted", "1001", "geometry"):
        assert terminal.outcome == "failed" and terminal.units == 0 and matched == 0
        if case in ("geometry", "1001"):
            assert terminal.reason == ("page-geometry" if case == "geometry" else "page-count")
    else:
        assert (
            terminal.outcome == "partial" and terminal.pages == pages and terminal.units == matched
        )
        if expected_count:
            assert (
                pages == expected_count
                and matched == expected_count * 5
                and terminal.reason == "native-text-only"
            )
        elif case == "columns":
            assert pages == 2 and matched == 5
        else:
            assert pages == 1 and matched == 0
            assert terminal.reason == (
                "image-without-native-text" if case == "image" else "no-native-text-unverified"
            )


def main() -> None:
    # This optional witness never runs native tools against a host filesystem.
    assert os.getuid() == 65532 and Path.cwd() == Path("/src")
    assert {name for _, name in socket.if_nameindex()} == {"lo"}
    assert all(
        os.statvfs(p).f_flag & os.ST_RDONLY for p in ("/", "/usr", "/src/worker", "/src/tests")
    )
    scratch = os.statvfs(ROOT)
    assert (
        not scratch.f_flag & os.ST_RDONLY
        and 0 < scratch.f_blocks * scratch.f_frsize <= 703 * 1024**2
    )
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("generate", "check"))
    parser.add_argument("case", choices=CASES)
    args = parser.parse_args()
    path = ROOT / f"pdf-scale-{args.case}.pdf"
    if args.action == "generate":
        generate(args.case, path)
    else:
        measure(args.case, path)


if __name__ == "__main__":
    main()
