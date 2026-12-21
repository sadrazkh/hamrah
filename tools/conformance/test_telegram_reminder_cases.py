"""Evaluate reminder eligibility at synthetic trigger instants."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/telegram_reminder_cases.json"


def evaluate(at, occurrence, chat, delivered):
    if not chat["consent"] or chat["muted"] or occurrence["done"] or occurrence["start"] is None:
        return None
    trigger = datetime.fromisoformat(occurrence["start"]) - timedelta(minutes=10)
    if at != trigger or occurrence["id"] in delivered:
        return None
    delivered.add(occurrence["id"])
    return {"kind": "taskReminder", "occurrence": occurrence["id"]}


class TelegramReminderCases(unittest.TestCase):
    def test_synthetic_trace(self):
        fixture = json.loads(FIXTURE.read_bytes())
        occurrences = fixture["occurrences"]
        delivered = set()
        for case in fixture["events"]:
            with self.subTest(case=case["label"]):
                result = evaluate(datetime.fromisoformat(case["at"]), occurrences[case["slot"]],
                                  case["chat"], delivered)
                self.assertEqual(case["expect"], result)
                if result is not None:
                    self.assertEqual({"kind", "occurrence"}, set(result))
        self.assertEqual({"occurrence-a", "occurrence-b"}, delivered)
