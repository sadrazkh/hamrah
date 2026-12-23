"""Synthetic 70-trial comparisons for the low-memory worksheet."""

from dataclasses import replace
import unittest

from comparison import Conditions, compare
from test_measurement import sheet


CONDITIONS = Conditions("emulator", "synthetic", "35", 3072, 4096, "fa-IR",
                        "charging", "offline", "debug", "A3")


class ComparisonTest(unittest.TestCase):
    def test_matching_complete_runs_with_ties(self):
        def change(rows):
            for index, row in enumerate(rows[:20]):
                rows[index] = (*row[:4], "34" if index < 19 else "96")

        result = compare(sheet(), sheet(change), CONDITIONS, CONDITIONS)
        self.assertEqual(result["status"], "comparable")
        self.assertEqual(
            [(item["phase"], item["locale"]) for item in result["groups"]],
            [("cold_launch", ""), ("offline_command", "en"), ("offline_command", "fa-IR")],
        )
        self.assertEqual(result["groups"][0]["median_delta_ms"], 10)
        self.assertEqual(result["groups"][0]["p95_delta_ms"], 10)
        self.assertEqual(result["groups"][1]["p95_delta_ms"], 0)

    def test_reports_crash_and_failure_separately_and_withholds_all_latency(self):
        def change(rows):
            rows[0] = (*rows[0][:3], "crash", "")
            rows[20] = (*rows[20][:3], "failed", "")

        result = compare(sheet(), sheet(change), CONDITIONS, CONDITIONS)
        self.assertEqual(result["status"], "failed_trials")
        self.assertEqual(result["groups"][0]["crash_delta"], 1)
        self.assertEqual(result["groups"][2]["failed_delta"], 1)
        self.assertTrue(all(item["median_delta_ms"] is None and item["p95_delta_ms"] is None
                            for item in result["groups"]))

    def test_missing_attempt_cannot_be_compared(self):
        with self.assertRaises(ValueError):
            compare(sheet(lambda rows: rows.pop()), sheet(), CONDITIONS, CONDITIONS)

    def test_changed_conditions_are_incomparable(self):
        for changed in (replace(CONDITIONS, device_kind="hardware"),
                        replace(CONDITIONS, ram_mib=4096),
                        replace(CONDITIONS, power_state="battery")):
            with self.subTest(changed=changed):
                result = compare(sheet(), sheet(), CONDITIONS, changed)
                self.assertEqual(result, {"status": "conditions_differ", "groups": []})

    def test_explicit_condition_manifest_is_required(self):
        for invalid in (None, replace(CONDITIONS, workload=""), replace(CONDITIONS, ram_mib=True)):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                compare(sheet(), sheet(), CONDITIONS, invalid)
