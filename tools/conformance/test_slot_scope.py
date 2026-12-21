"""Exercise synthetic payment-slot review without invoking a ledger."""
from calendar import monthrange
from copy import deepcopy
from datetime import date
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/slot_scope.json"


def dates(anchor, months, policy):
    result = []
    for offset in range(months):
        year, month = divmod(anchor.year * 12 + anchor.month - 1 + offset, 12)
        month += 1
        limit = monthrange(year, month)[1]
        if policy == "skip" and limit < anchor.day:
            continue
        result.append(date(year, month, min(anchor.day, limit)).isoformat())
    return result


def selection(slots, boundary):
    return [(slot["id"], slot["version"]) for slot in slots
            if slot["originalDay"] >= boundary and slot["state"] == "open"]


def review_cancellation(slots, boundary, approved):
    if selection(slots, boundary) != approved or not approved:
        return None
    ids = {slot_id for slot_id, _ in approved}
    return [dict(slot, state="cancelled") if slot["id"] in ids else deepcopy(slot) for slot in slots]


class SlotScopeCases(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_bytes())

    def test_january_anchor_and_independent_deferral(self):
        plan = self.fixture
        for policy, expected in plan["dates"].items():
            self.assertEqual(dates(date.fromisoformat(plan["anchor"]), 5, policy), expected)
        original = deepcopy(plan["slots"])
        deferred = deepcopy(original)
        detail = plan["deferral"]
        target = next(item for item in deferred if item["id"] == detail["id"])
        target["dueDay"] = detail["to"]
        self.assertEqual(detail["expectedOriginalDay"], target["originalDay"])
        self.assertEqual([detail["id"]], [a["id"] for a, b in zip(original, deferred) if a != b])

    def test_future_cancellation_and_stale_paid_race(self):
        slots = self.fixture["slots"]
        boundary = self.fixture["boundary"]
        approved = [tuple(item) for item in self.fixture["selection"]]
        self.assertEqual(approved, selection(slots, boundary))
        cancelled = review_cancellation(slots, boundary, approved)
        self.assertIsNotNone(cancelled)
        self.assertEqual(self.fixture["newlyCancelled"],
                         [a["id"] for a, b in zip(cancelled, slots) if a != b])
        after_payment = deepcopy(slots)
        race = self.fixture["race"]
        target = next(item for item in after_payment if item["id"] == race["id"])
        target.update(state="paid", version=race["version"], paymentId=race["paymentId"])
        ledger = deepcopy(race["ledger"])
        before = (deepcopy(after_payment), deepcopy(ledger))
        self.assertIsNone(review_cancellation(after_payment, boundary, approved))
        self.assertEqual(before, (after_payment, ledger))
