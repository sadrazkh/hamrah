"""Synthetic paired comparisons for the V1.3 report."""
from copy import deepcopy
from pathlib import Path
import unittest

from speech_comparison import compare_conditions
from speech_score import load_json


FIXTURES = Path(__file__).resolve().parents[2] / "tests/fixtures"


class SpeechComparisonTest(unittest.TestCase):
    def setUp(self):
        self.corpus = load_json(FIXTURES / "speech-corpus.json")
        self.fixture = load_json(FIXTURES / "speech_comparison.json")

    def compare(self):
        return compare_conditions(self.corpus, self.fixture["baseline"], self.fixture["candidate"])

    def test_exact_metrics_and_zero_usable(self):
        report = self.compare()
        self.assertEqual(len(report), 8)
        row = next(r for r in report if (r["condition"], r["locale"], r["split"]) ==
                   ("synthetic-noisy", "fa-IR", "held-out"))
        self.assertEqual(row["candidate"], {
            "trials": 1,
            "fields": {key: {"explicit": {"correct": 0, "total": 0},
                             "expectedAbsent": {"correct": 0, "total": 0}}
                       for key in ("amountIrr", "unit", "date")},
            "failures": {"timeout": 1},
            "p95Ms": 900,
            "peakExtraMiB": 32,
            "usable": 0,
            "costMicrousd": 145,
            "costPerUsableMicrousd": None,
        })
        self.assertEqual(row["baseline"]["usable"], 1)
        self.assertEqual(row["baseline"]["costPerUsableMicrousd"], 50)
        self.assertEqual(row["baseline"]["fields"]["date"]["explicit"], {"correct": 1, "total": 1})

    def test_deterministic_and_keeps_scope(self):
        expected = self.compare()
        before = deepcopy(self.fixture)
        for group in self.fixture.values():
            for sheet in group.values():
                sheet["trials"].reverse()
                sheet["typed"].reverse()
        self.assertEqual(self.compare(), expected)
        for group in self.fixture.values():
            for sheet in group.values():
                sheet["trials"].reverse()
                sheet["typed"].reverse()
        self.assertEqual(self.fixture, before)
        self.assertNotIn("synthetic-local", repr(expected))
        self.assertNotIn("prediction", repr(expected))
        self.assertNotIn("wordErrors", repr(expected))

    def test_missing_or_incompatible_groups(self):
        candidate = self.fixture["candidate"]
        quiet = candidate.pop("synthetic-quiet")
        with self.assertRaisesRegex(ValueError, "condition"):
            self.compare()
        candidate["synthetic-quiet"] = quiet
        original = quiet["trials"][:]
        quiet["trials"].extend(dict(row, repetition=2) for row in original)
        quiet["repetitions"] += 1
        with self.assertRaisesRegex(ValueError, "repetition"):
            self.compare()
        quiet["repetitions"] -= 1
        quiet["trials"] = original
        quiet["typed"][0]["prediction"]["amountIrr"] += 1
        with self.assertRaisesRegex(ValueError, "typed"):
            self.compare()
        quiet["typed"][0]["prediction"]["amountIrr"] -= 1
        quiet["trials"].pop()
        with self.assertRaisesRegex(ValueError, "Missing trials"):
            self.compare()
