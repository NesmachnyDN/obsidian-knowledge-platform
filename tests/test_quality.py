"""Negative controls for the bootstrap inventory guard."""

import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.quality import REQUIRED, inventory_findings, main, source_findings


class QualityTests(unittest.TestCase):
    def test_baseline(self) -> None:
        self.assertEqual(inventory_findings([Path(p) for p in REQUIRED]), [])

    def test_relocated_required_documents_cannot_be_substituted_at_root(self) -> None:
        moved = {
            "docs/product/SPEC.md",
            "docs/product/ROADMAP.md",
            "docs/product/ACCEPTANCE.md",
            "docs/architecture/ARCHITECTURE.md",
            "docs/architecture/REUSE.md",
        }
        self.assertTrue(moved <= REQUIRED)
        paths = [Path(p) for p in REQUIRED - moved] + [Path(p).name for p in moved]
        findings = inventory_findings([Path(p) for p in paths])
        self.assertEqual(findings, [f"Missing required file: {p}" for p in sorted(moved)])

    def test_missing_and_private(self) -> None:
        findings = inventory_findings([Path(".env"), Path("unknown/module.py")])
        self.assertTrue(any("Missing required" in item for item in findings))
        self.assertTrue(any("Forbidden private" in item for item in findings))
        self.assertTrue(any("undeclared source" in item for item in findings))

    def test_runtime_requires_tests(self) -> None:
        findings = inventory_findings(
            [Path(p) for p in REQUIRED] + [Path("worker/main.py"), Path("core/search.ts")]
        )
        self.assertIn("Python runtime requires product tests", findings)
        self.assertIn("JS/TS runtime requires product tests", findings)

    def test_model_requires_conformance(self) -> None:
        self.assertIn(
            "Metamodel artifacts require conformance tests",
            inventory_findings([Path("model/core.yaml")]),
        )

    def test_budgets(self) -> None:
        self.assertTrue(source_findings(Path("src/big.py"), "\n" * 501))
        self.assertEqual(source_findings(Path("tests/test_big.py"), "\n" * 501), [])
        body = "def f():\n" + "    pass\n" * 151
        self.assertTrue(any("symbol" in item for item in source_findings(Path("src/a.py"), body)))

    def test_suppressions(self) -> None:
        for path, content in (
            ("src/a.py", "x = 1 # " + "noqa\n"),
            ("core/a.ts", "// " + "eslint-disable\n"),
            ("core/b.ts", "// " + "@ts-ignore\n"),
        ):
            self.assertTrue(source_findings(Path(path), content))
        self.assertEqual(source_findings(Path("src/a.py"), 'x = "noqa"\n'), [])

    def test_main(self) -> None:
        with patch("scripts.quality.subprocess.run") as run:
            run.return_value.stdout = "\0".join(sorted(REQUIRED)).encode()
            self.assertEqual(main(), 0)
            run.return_value.stdout = b""
            self.assertEqual(main(), 1)


if __name__ == "__main__":
    unittest.main()
