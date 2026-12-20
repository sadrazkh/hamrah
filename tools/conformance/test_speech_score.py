"""V1.1 uses invented measurements and never invokes an engine."""
from copy import deepcopy
from pathlib import Path
import unittest

from tools.conformance.speech_score import load_json, score

FIXTURES = Path(__file__).resolve().parents[2] / "tests" / "fixtures"


class SpeechScore(unittest.TestCase):
    def setUp(self):
        self.corpus = load_json(FIXTURES / "speech-corpus.json")
        self.sheet = load_json(FIXTURES / "speech-scores.json")

    def test_separates_field_accuracy_from_word_errors_and_failures(self):
        report = {(row["engine"], row["locale"], row["split"]): row
                  for row in score(self.corpus, self.sheet)}
        self.assertEqual(len(report), 8)
        row = report["synthetic-local", "en", "held-out"]
        self.assertEqual(row["transcript"], {"wordErrors": 1, "referenceWords": 8})
        self.assertEqual(row["typedFields"]["amountIrr"]["explicit"], {"correct": 1, "total": 1})
        self.assertEqual(row["speechFields"]["amountIrr"]["explicit"], {"correct": 0, "total": 1})
        self.assertEqual(row["speechFields"]["unit"]["explicit"], {"correct": 0, "total": 1})
        self.assertEqual(row["speechFields"]["date"]["explicit"], {"correct": 1, "total": 1})
        self.assertEqual(row["speechFieldsOnExactTranscript"]["date"]["explicit"]["total"], 0)
        self.assertEqual(row["latencyMs"], {"n": 1, "p50": 250, "p95": 250})
        self.assertEqual(row["peakExtraMiB"], 38)
        self.assertEqual(row["costMicrousd"], 0)

        row = report["synthetic-local", "fa-IR", "held-out"]
        self.assertEqual(row["typedFields"]["date"]["explicit"], {"correct": 0, "total": 1})
        self.assertEqual(row["speechFieldsOnExactTranscript"]["date"]["explicit"], {"correct": 1, "total": 1})
        self.assertEqual(row["speechFields"]["unit"]["expectedAbsent"], {"correct": 1, "total": 1})

        row = report["synthetic-hosted", "fa-IR", "held-out"]
        self.assertEqual(row["failures"], {"timeout": 1})
        self.assertEqual(row["trials"], 1)
        self.assertEqual(row["successfulTrials"], 0)
        self.assertEqual(row["speechFields"]["date"]["explicit"]["total"], 0)
        self.assertEqual(row["latencyMs"]["p95"], 5000)
        self.assertEqual(row["costMicrousd"], 2000)

    def test_rejects_missing_duplicate_and_unplanned_trials(self):
        for trials in (self.sheet["trials"][1:],
                       self.sheet["trials"] + self.sheet["trials"][:1],
                       [dict(self.sheet["trials"][0], repetition=2), *self.sheet["trials"][1:]]):
            with self.subTest(count=len(trials)), self.assertRaises(ValueError):
                score(self.corpus, dict(self.sheet, trials=trials))
        with self.assertRaisesRegex(ValueError, "Missing typed baseline"):
            score(self.corpus, dict(self.sheet, typed=self.sheet["typed"][1:]))

    def test_rejects_translated_or_repeated_content_across_splits(self):
        self.corpus["cases"][3]["contentGroup"] = "purchase-01"
        with self.assertRaisesRegex(ValueError, "overlap"):
            score(self.corpus, self.sheet)

    def test_rejects_raw_content_or_free_text_in_measurements(self):
        for field in ("audio", "transcript", "source", "notes"):
            sheet = deepcopy(self.sheet)
            sheet["trials"][0][field] = "synthetic example of disallowed content"
            with self.subTest(field=field), self.assertRaises(ValueError):
                score(self.corpus, sheet)
        for field, value in (("amountIrr", True), ("unit", "personal text"),
                             ("date", "recording.wav")):
            sheet = deepcopy(self.sheet)
            sheet["trials"][0]["prediction"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                score(self.corpus, sheet)
