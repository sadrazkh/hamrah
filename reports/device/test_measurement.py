import csv
import io
import unittest

from measurement import FIELDS, TRIALS, validate


def sheet(changes=None):
    source = io.StringIO()
    rows = [(phase, attempt, locale, "ok", "24") for (phase, attempt), locale in TRIALS.items()]
    if changes:
        changes(rows)
    writer = csv.writer(source)
    writer.writerow(FIELDS)
    writer.writerows(rows)
    source.seek(0)
    return source


class MeasurementTests(unittest.TestCase):
    def test_complete_repetitions_and_separate_crashes(self):
        def mark_crash(rows):
            rows[0] = ("cold_launch", "1", "", "crash", "")

        cold, en, fa = validate(sheet(mark_crash))
        self.assertEqual((19, 1, 0), (cold["ok"], cold["crash"], cold["failed"]))
        self.assertEqual(24, cold["p95_ms"])
        self.assertEqual(25, en["ok"])
        self.assertEqual(25, fa["ok"])

    def test_reject_incomplete_or_malformed_sheet(self):
        for invalid in (
            lambda rows: rows.pop(),
            lambda rows: rows.append(rows[0]),
            lambda rows: rows.__setitem__(0, ("cold_launch", "1", "", "", "")),
            lambda rows: rows.__setitem__(0, ("cold_launch", "1", "", "ok", "nan")),
            lambda rows: rows.__setitem__(0, ("cold_launch", "1", "", "crash", "0")),
            lambda rows: rows.__setitem__(35, ("offline_command", "16", "fa-IR", "ok", "24")),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                validate(sheet(invalid))
