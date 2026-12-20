"""Replay proposed payment reminder vectors without a delivery channel."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import unittest
from zoneinfo import ZoneInfo


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/due-alerts.json"


def due_alert(slots, case, zone, window):
    now = datetime.fromisoformat(case["at"])
    if not case.get("enabled", True):
        return None
    if case.get("offline") and (
        not case.get("grantUntil") or now >= datetime.fromisoformat(case["grantUntil"])
    ):
        return None

    delivered = set(case.get("delivered", []))
    eligible = []
    for slot in slots:
        if slot["state"] != "open" or not slot["accessible"] or not slot["enabled"]:
            continue
        token = f"{slot['id']}:{slot['version']}"
        if not slot["alertTime"] or token in delivered:
            continue
        trigger = datetime.fromisoformat(
            f"{slot['dueDay']}T{slot['alertTime']}"
        ).replace(tzinfo=zone).astimezone(now.tzinfo)
        if timedelta(0) <= now - trigger < window:
            eligible.append(token)

    if not eligible:
        return None
    return {"kind": "payment_due_review", "slots": sorted(eligible)}


class DueAlertVectors(unittest.TestCase):
    def test_generic_review_signal_only(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        zone = ZoneInfo(fixture["timeZone"])
        window = timedelta(seconds=fixture["catchUpSeconds"])
        for case in fixture["cases"]:
            with self.subTest(case=case["id"]):
                slots = fixture["slots"]
                before = json.dumps(slots, sort_keys=True)
                expected = case["expected"]
                result = due_alert(slots, case, zone, window)
                self.assertEqual(
                    result,
                    {"kind": "payment_due_review", "slots": expected} if expected else None,
                )
                self.assertEqual(json.dumps(slots, sort_keys=True), before)
