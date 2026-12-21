"""Synthetic D1.4 recurrence oracle for the tabulated Jalali interval."""
from copy import deepcopy
from datetime import date, timedelta
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/series_scope.json"


def replay_dates(anchor, months, policy):
    """Use explicit month starts and the original day for each step."""
    anchor_day = int(anchor[-2:])
    for month in months:
        length = month["length"]
        if policy == "skip" and anchor_day > length:
            continue
        day = min(anchor_day, length)
        civil = f"{month['month']}-{day:02d}"
        local = date.fromisoformat(month["firstGregorian"]) + timedelta(days=day - 1)
        yield [civil, local.isoformat()]


def review_scope(series, base_version):
    """Preview IDs only. The fixture cannot mutate a series or schedule notifications."""
    rows = series["rows"]
    if base_version != series["version"]:
        return "stale", [], rows, []

    affected, unchanged, reminder_eligible = [], [], []
    for row in rows:
        eligible = (row["originalDay"] >= series["fromOriginalDay"]
                    and row["state"] == "open" and not row["override"])
        if eligible:
            affected.append(row["id"])
            if row["time"] is not None and series["reminderMinutes"] >= 0:
                reminder_eligible.append(row["id"])
        else:
            unchanged.append(row)
    return "review", affected, unchanged, reminder_eligible


class SeriesScopeVectors(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_jalali_month_end_and_return_to_original_anchor(self):
        calendar = self.fixture["calendar"]
        self.assertEqual(calendar["anchor"][:7], calendar["months"][0]["month"])
        for month, following in zip(calendar["months"], calendar["months"][1:]):
            end = date.fromisoformat(month["firstGregorian"]) + timedelta(days=month["length"])
            self.assertEqual(end.isoformat(), following["firstGregorian"])
        for policy, expected in calendar["expected"].items():
            with self.subTest(policy=policy):
                self.assertEqual(list(replay_dates(calendar["anchor"], calendar["months"], policy)), expected)

    def test_review_preserves_exceptions_and_never_prompts_for_date_only(self):
        series = self.fixture["review"]
        original = deepcopy(series)
        original_days = {day for _, day in self.fixture["calendar"]["expected"]["last-day"]}
        self.assertTrue(all(row["originalDay"] in original_days for row in series["rows"]))
        original_by_id = {row["id"]: row for row in original["rows"]}
        for case in original["cases"]:
            with self.subTest(case=case["name"]):
                status, affected, unchanged, reminders = review_scope(series, case["baseVersion"])
                self.assertEqual(status, case["status"])
                self.assertEqual(affected, case["affected"])
                self.assertEqual(unchanged, [original_by_id[row_id] for row_id in case["unchanged"]])
                self.assertEqual(reminders, case["reminderEligible"])
                self.assertEqual(series, original)
