import hashlib
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tests.perf_storage_corpus import LIMITS, MIB, TIERS, generate


class PerfStorageCorpusTest(unittest.TestCase):
    def test_smoke_is_reproducible_with_authored_gold(self) -> None:
        with TemporaryDirectory() as first, TemporaryDirectory() as second:
            a, b = Path(first), Path(second)
            total = generate(a, "smoke")
            self.assertEqual(total, generate(b, "smoke"))
            manifest = (a / "manifest.jsonl").read_bytes()
            self.assertEqual(manifest, (b / "manifest.jsonl").read_bytes())
            rows = [json.loads(line) for line in manifest.splitlines()]
            self.assertEqual([r["format"] for r in rows], ["md", "md", "pdf", "docx"])
            self.assertEqual(sum(r["bytes"] for r in rows), total)
            self.assertLess(total, MIB)
            self.assertEqual(
                rows[2]["gold"][-1], {"page": 3, "text": "PAGE-0003 REPEAT-42 LATE-99"}
            )
            self.assertIn("INNER-142 Вложенная ячейка", [unit[-1] for unit in rows[3]["gold"]])
            for row in rows:
                raw = (a / "sources" / row["path"]).read_bytes()
                self.assertEqual(hashlib.sha256(raw).hexdigest(), row["sha256"])
                self.assertEqual(row["bytes"], len(raw))
                self.assertLessEqual(len(raw), LIMITS[row["format"]])
            with self.assertRaises(FileExistsError):
                generate(a, "smoke")

    def test_tier_plans(self) -> None:
        for md, pdf, doc, cap in TIERS.values():
            self.assertLessEqual(md + pdf + doc, 10000)
            self.assertLessEqual(pdf + doc, 1000)
            self.assertLessEqual(cap, 2304)
