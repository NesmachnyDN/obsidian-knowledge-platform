"""Verify actual authored inputs and static locator oracles, without native conversion."""

import hashlib
import json
import re
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

from tests.p1b_binary_load_fixtures import load_manifest, materialize_load
from tools.p1a_fixtures import FIXTURES, SIZES


class BinaryLoadControls(unittest.TestCase):
    def check_pdf(self, raw: bytes, index: int) -> None:
        marker = f"LOAD-PDF-{index:06d}".encode()
        streams = re.findall(rb"\nstream\n(.*?)\nendstream", raw, flags=re.DOTALL)
        self.assertEqual(len(streams), 1 + index % 2)
        self.assertEqual(raw.count(b"/Type /Page "), len(streams))
        self.assertEqual(raw.count(marker), 1)
        self.assertIn(b"(" + marker + b") Tj", streams[-1])
        for page, stream in enumerate(streams):
            self.assertEqual(stream.count(b" Tj"), 4 + 5 * (index % 4) + (page == len(streams) - 1))

    def check_docx(self, raw: bytes, index: int) -> None:
        marker = f"LOAD-DOCX-{index:06d}".encode()
        with ZipFile(BytesIO(raw)) as zipped:
            self.assertEqual(
                set(zipped.namelist()), {"[Content_Types].xml", "_rels/.rels", "word/document.xml"}
            )
            self.assertTrue(all(info.compress_type == ZIP_STORED for info in zipped.infolist()))
            content = zipped.read("word/document.xml")
        self.assertEqual(content.count(marker), 1)
        body, end = content.split(b"<w:body>", 1)[1].split(b"</w:body>")
        self.assertEqual(end, b"</w:document>")
        before, table = body.split(b"<w:tbl>")
        # The serialized body grammar is deliberately simple. No held XML parser
        # or conversion code is invoked. Count original direct paragraph children.
        blocks = re.findall(rb"<w:p>.*?</w:p>", before)
        self.assertEqual(b"".join(blocks), before)
        self.assertEqual(len(blocks), 1 + 2 + 3 * (index % 4))
        self.assertIn(b'w:val="Heading1"', blocks[0])
        self.assertTrue(all(b'w:val="ListBullet"' in block for block in blocks[1:]))
        self.assertIn("Синтетический контроль".encode(), blocks[0])
        # Body child len(blocks), table child 1 (row after grid), cell 0,
        # paragraph child 1 (after tcPr): original path [0, len(blocks), 1, 0, 1].
        # One physical cell covers the two grid columns, marker occupies its whole span.
        self.assertEqual(
            table,
            b'<w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
            b'<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>'
            b"<w:p><w:r><w:t>" + marker + b"</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
        )

    def test_scaled_actual_files_and_frozen_manifest(self) -> None:
        raw = (FIXTURES.parent / "p1b-binary-load" / "authority.json").read_bytes()
        self.assertEqual(
            hashlib.sha256(raw).hexdigest(),
            "e04f1d5fba2d6b70731d3bc7c600a2cbeb84d22f6ecb3ed68f3e0ad47bdcbb44",
        )
        authority = json.loads(raw)
        seeds = json.loads((FIXTURES / "seed.json").read_text(encoding="utf-8"))
        previous: dict[str, str] = {}
        with tempfile.TemporaryDirectory() as tmp:
            for size in SIZES:
                root = Path(tmp) / str(size)
                materialize_load(root, size)
                self.assertEqual(len(list(root.iterdir())), size)
                self.assertEqual(load_manifest(root), authority["corpora"][str(size)])
                for seed in seeds:
                    path = root / seed["path"]
                    if seed["scope"] == "public":
                        self.assertEqual(path.read_bytes(), seed["utf8"].encode())
                    else:
                        self.assertFalse(path.exists())
                self.assertFalse((root / "b000043.md").exists())
                self.assertTrue((root / "b000042.md").exists())
                current = self.check_binaries(root, size)
                self.assertEqual(len(set(current.values())), size // 10)
                self.assertEqual({name: current[name] for name in previous}, previous)
                previous = current
            with self.assertRaises(FileExistsError):
                materialize_load(Path(tmp) / "100", 100)
            with self.assertRaises(ValueError):
                materialize_load(Path(tmp) / "bad", 101)
            self.assertFalse((Path(tmp) / "bad").exists())

    def check_binaries(self, root: Path, size: int) -> dict[str, str]:
        observed = {}
        for suffix, check in (("pdf", self.check_pdf), ("docx", self.check_docx)):
            lengths = set()
            for index in range(size // 20):
                name = f"load-{suffix}-{index:06d}.{suffix}"
                raw = (root / name).read_bytes()
                self.assertLessEqual(len(raw), 64 * 1024)
                check(raw, index)
                lengths.add(len(raw))
                observed[name] = hashlib.sha256(raw).hexdigest()
            self.assertGreaterEqual(len(lengths), 4)
        return observed
