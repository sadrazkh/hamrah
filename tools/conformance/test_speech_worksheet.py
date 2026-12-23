"""Verify blank paired worksheets and synthetic completion with the scorer."""

from copy import deepcopy
from pathlib import Path
import unittest

from speech_comparison import compare_conditions
from speech_score import load_json
from speech_worksheet import make_sheets


FIXTURES = Path(__file__).resolve().parents[2] / "tests/fixtures"


class SpeechWorksheetTest(unittest.TestCase):
    def setUp(self):
        self.corpus = load_json(FIXTURES / "speech-corpus.json")

    def test_blanks_are_deterministic_and_cannot_score(self):
        pair = make_sheets(self.corpus)
        self.assertEqual(pair, make_sheets(self.corpus))
        ids = sorted(case["id"] for case in self.corpus["cases"])
        for arm in pair.values():
            for sheet in arm.values():
                self.assertEqual([row["case"] for row in sheet["typed"]], ids)
                self.assertEqual([row["case"] for row in sheet["trials"]], ids)
                for observation in sheet["trials"]:
                    for name in observation.keys() - {"case", "engine", "repetition"}:
                        self.assertIsNone(observation[name])
                self.assertTrue(all(row["prediction"] is None for row in sheet["typed"]))
        with self.assertRaises(ValueError):
            compare_conditions(self.corpus, **pair)

    def test_synthetic_observations_complete_the_scoring_inputs(self):
        pair = make_sheets(self.corpus)
        expected = {case["id"]: case["expected"] for case in self.corpus["cases"]}
        for arm in pair.values():
            for sheet in arm.values():
                for typed in sheet["typed"]:
                    typed["prediction"] = dict(expected[typed["case"]])
                for trial in sheet["trials"]:
                    trial.update(
                        status="ok", latencyMs=12, peakExtraMiB=5, costMicrousd=0,
                        wordErrors=0, referenceWords=3, prediction=dict(expected[trial["case"]]),
                    )
        rows = compare_conditions(self.corpus, **pair)
        self.assertEqual(len(rows), 8)
        self.assertTrue(all(row["baseline"] == row["candidate"] for row in rows))

        modified = deepcopy(pair)
        modified["candidate"]["synthetic-quiet"]["trials"].pop()
        with self.assertRaisesRegex(ValueError, "Missing trials"):
            compare_conditions(self.corpus, **modified)

        modified = deepcopy(pair)
        trials = modified["baseline"]["synthetic-quiet"]["trials"]
        trials[0] = deepcopy(trials[1])
        with self.assertRaisesRegex(ValueError, "Duplicate trial"):
            compare_conditions(self.corpus, **modified)

    def test_duplicate_and_invalid_corpus_cases_are_rejected(self):
        duplicated = deepcopy(self.corpus)
        duplicated["cases"].append(duplicated["cases"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate or invalid corpus case"):
            make_sheets(duplicated)
        invalid = deepcopy(self.corpus)
        invalid["cases"][0]["id"] = "unexpected ID"
        with self.assertRaisesRegex(ValueError, "Duplicate or invalid corpus case"):
            make_sheets(invalid)
