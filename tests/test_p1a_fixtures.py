"""Fixture integrity tests, not evidence that the lexical engine exists."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from tests.p1b_mixed_fixtures import materialize_markdown
from tools.p1a_fixtures import FIXTURES, SIZES, materialize, records


class P1aFixturesTests(unittest.TestCase):
    def test_seed_bytes_and_locations(self) -> None:
        seeds = json.loads((FIXTURES / "seed.json").read_text(encoding="utf-8"))
        self.assertEqual(len(seeds), 24)
        for seed in seeds:
            raw = seed["utf8"].encode("utf-8")
            self.assertEqual(hashlib.sha256(raw).hexdigest(), seed["sha256"])
            for unit in seed["units"]:
                self.assertEqual(raw[unit["start"] : unit["end"]].decode("utf-8"), unit["excerpt"])
        self.assertEqual(seeds[16]["outcome"], "empty")
        self.assertEqual(seeds[16]["utf8"], "")
        self.assertIn("\r\n", seeds[17]["utf8"])

    def test_oracle_targets(self) -> None:
        oracle = json.loads((FIXTURES / "oracle.json").read_text(encoding="utf-8"))
        self.assertEqual(oracle["p0_judgments"], 39)
        self.assertEqual(len(oracle["cases"]), 66)
        p0 = json.dumps(oracle["cases"][:39], ensure_ascii=False, separators=(",", ":")).encode()
        self.assertEqual(
            hashlib.sha256(p0 + b"\n").hexdigest(),
            "b0621800af41a02cf0bc7e830bc4cc7a5778d64da022dbd9cdd20272e2ad091b",
        )
        seeds = json.loads((FIXTURES / "seed.json").read_text(encoding="utf-8"))
        targets = {
            f"{seed['source_id']}:{unit['id']}": seed["scope"]
            for seed in seeds
            for unit in seed["units"]
        }
        targets.update({"b000042:h1": "public", "b000043:h1": "restricted"})
        for _, scope, _, expected in oracle["cases"]:
            for target in expected:
                self.assertEqual(targets[target], scope)

    def test_materialized_corpora(self) -> None:
        manifests = json.loads((FIXTURES / "manifest.json").read_text(encoding="utf-8"))
        backgrounds = json.loads((FIXTURES / "background-gold.json").read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as tmp:
            for size in SIZES:
                root = Path(tmp) / str(size)
                digest, count_bytes = materialize(root, size)
                self.assertEqual(len(list(root.glob("*.md"))), size)
                self.assertEqual({"sha256": digest, "bytes": count_bytes}, manifests[str(size)])
                self.assertEqual((root / "g17.md").read_bytes(), b"")
                for gold in backgrounds:
                    raw = (root / (gold["source_id"] + ".md")).read_bytes()
                    self.assertEqual(hashlib.sha256(raw).hexdigest(), gold["sha256"])
                    unit = gold["unit"]
                    self.assertEqual(
                        raw[unit["start"] : unit["end"]].decode("utf-8"), unit["excerpt"]
                    )
            with self.assertRaises(FileExistsError):
                materialize(Path(tmp) / "100", 100)
            with self.assertRaises(ValueError):
                materialize(Path(tmp) / "bad", 101)

    def test_record_bounds(self) -> None:
        with self.assertRaises(ValueError):
            list(records(0))

    def test_discriminating_pairs_and_duplicate_kind(self) -> None:
        seeds = json.loads((FIXTURES / "seed.json").read_text(encoding="utf-8"))
        oracle = json.loads((FIXTURES / "oracle.json").read_text(encoding="utf-8"))
        queries = {
            (phrase, scope, predicate): expected
            for phrase, scope, predicate, expected in oracle["cases"]
        }
        pairs: tuple[tuple[str, str, str, object, str, str, str], ...] = (
            ("BOOL", "flag", "flagTrue", True, "flagQuotedTrue", "True", "true"),
            ("NUM", "count", "count16", 16, "countQuoted16", "16", "16"),
            ("NULL", "value", "valueNull", None, "valueQuotedNull", "null", "null"),
        )
        for offset, (marker, prop, native, value, quoted, literal, raw) in enumerate(pairs):
            prefix = f"MARKER-{marker}-PAIR"
            a, b = seeds[18 + offset * 2 : 20 + offset * 2]
            self.assertEqual(a["units"][0]["excerpt"], b["units"][0]["excerpt"])
            self.assertIn(f"{prop}:\n- {raw}\n", a["utf8"])
            self.assertIn(f"{prop}:\n- '{literal}'\n", b["utf8"])
            for seed, predicate, expected_value in ((a, native, value), (b, quoted, literal)):
                member = seed["properties"][1]
                self.assertEqual(member["key"], prop)
                self.assertEqual(member["type"], "list")
                self.assertEqual(member["value"], [expected_value])
                self.assertIs(type(member["value"][0]), type(expected_value))
                self.assertEqual(queries[prefix, "public", predicate], [f"{seed['source_id']}:h1"])
            self.assertEqual(
                queries[prefix, "public", "any"], [f"{a['source_id']}:h1", f"{b['source_id']}:h1"]
            )
        self.assertEqual(seeds[13]["source_id"], "g14")
        self.assertEqual(seeds[13]["properties"], [])
        self.assertEqual(seeds[13]["outcome"], "partial")
        self.assertEqual(seeds[13]["partial_reason"], "duplicate-frontmatter-key")
        for predicate in ("adr", "note"):
            self.assertEqual(queries["DUPLICATE-PROPS", "public", predicate], [])

    def test_mixed_corpora_frozen_authority(self) -> None:
        raw = (FIXTURES.parent / "p1b-mixed" / "authority.json").read_bytes()
        self.assertEqual(
            hashlib.sha256(raw).hexdigest(),
            "8ffa82bff13b77a2d5ba8bd93790148109225bb19297e96f8abebf7cffb50079",
        )
        authority = json.loads(raw)
        with tempfile.TemporaryDirectory() as tmp:
            for size in SIZES:
                root = Path(tmp) / str(size)
                ids = materialize_markdown(root, size)
                self.assertEqual(len(set(ids)), size - 7)
                self.assertNotIn("g03", ids)
                self.assertNotIn("b000043", ids)
                self.assertIn("b000042", ids)
                digest = hashlib.sha256()
                count = 0
                for source_id in ids:
                    name = source_id + ".md"
                    body = (root / name).read_bytes()
                    count += len(body)
                    digest.update(f"{name}\0public\0{hashlib.sha256(body).hexdigest()}\n".encode())
                for entry in authority["binary"]:
                    suffix = Path(entry["name"]).suffix
                    digest.update(f"{entry['id']}{suffix}\0public\0{entry['sha256']}\n".encode())
                    count += entry["bytes"]
                self.assertEqual(
                    {"sha256": digest.hexdigest(), "bytes": count, "markdown": len(ids)},
                    authority["corpora"][str(size)],
                )
            with self.assertRaises(FileExistsError):
                materialize_markdown(Path(tmp) / "100", 100)
            with self.assertRaises(ValueError):
                materialize_markdown(Path(tmp) / "bad", 101)
