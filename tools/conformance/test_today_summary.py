"""Replay a synthetic Today summary over registered-read responses."""
from datetime import datetime
import json
from pathlib import Path
import unittest
from zoneinfo import ZoneInfo


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/today_summary.json"


class TodaySummary:
    """Track only the read results and indicators used in this fixture."""

    def __init__(self, fixture):
        self.fixture = fixture
        self.day = None
        self.point = None
        self.active = True
        self.offline = False
        self.pages = {}
        self.money = None
        self.draft = None

    def apply(self, step):
        action = step["action"]
        if action == "clock":
            self.day = datetime.fromisoformat(step["at"]).astimezone(
                ZoneInfo(self.fixture["zone"])
            ).date().isoformat()
        elif action == "offline":
            self.offline = True
        elif action == "signOut":
            self.active = False
            self.day = self.point = self.money = self.draft = None
            self.pages.clear()
        elif action == "read":
            if self.active and not self.offline:
                self.read(self.fixture["reads"][step["ref"]])
        else:
            raise ValueError(f"Unknown synthetic event {action}")

    def read(self, record):
        operation = record["operationName"]
        variables = record["variables"]
        key = {"Today": "today", "ReviewMoney": "finances", "ReviewDraft": "draft"}[operation]
        view = record["response"]["data"][key]
        point = tuple(view["snapshot"][name] for name in ("workspaceId", "epoch", "revision"))
        if point[0] != self.fixture["workspace"] or point[0] != variables["ws"]:
            return
        if self.point is None:
            self.point = point
        if point != self.point:
            return

        if operation == "Today":
            day = variables["day"]
            if day not in {self.day, self.fixture["priorDay"]}:
                return
            pages = self.pages.setdefault(day, {})
            after = variables["after"]
            if after in pages:
                return
            if pages:
                last = next(reversed(pages.values()))["tasks"]["pageInfo"]
                if not last["hasNextPage"] or last["endCursor"] != after:
                    return
            elif after is not None:
                return
            pages[after] = view
        elif operation == "ReviewMoney":
            self.money = view
        else:
            self.draft = view

    def task_count(self, date):
        keys = {
            task["occurrenceId"]
            for page in self.pages.get(date, {}).values()
            for task in page["tasks"]["nodes"]
            if task["state"] == "open" and task["plannedDate"] == date
        }
        return len(keys)

    def complete_day(self, date):
        pages = self.pages.get(date, {})
        return bool(pages) and not next(reversed(pages.values()))["tasks"]["pageInfo"]["hasNextPage"]

    def view(self):
        if not self.active:
            return None
        first = self.pages.get(self.day, {}).get(None, {})
        slots = {slot["installmentId"]: int(slot["outstanding"])
                 for slot in first.get("duePayments", []) if slot["dueOn"] == self.day}
        items = self.draft["items"] if self.draft is not None else []
        partial = (not self.complete_day(self.day)
                   or not self.complete_day(self.fixture["priorDay"])
                   or self.money is None or self.money["entries"]["pageInfo"]["hasNextPage"]
                   or self.draft is None)
        return {
            "day": self.day,
            "overdue": self.task_count(self.fixture["priorDay"]) if self.fixture["priorDay"] < self.day else 0,
            "due": self.task_count(self.day),
            "slots": len(slots),
            "outstandingIrr": str(sum(slots.values())) if "duePayments" in first else None,
            "readyDrafts": sum(item["state"] == "ready" for item in items),
            "incompleteDrafts": sum(item["state"] == "incomplete" for item in items),
            "todayNetIrr": first.get("expenses"),
            "periodNetIrr": self.money["netExpense"] if self.money is not None else None,
            "partial": partial,
            "offline": self.offline,
        }


class TodaySummaryTests(unittest.TestCase):
    def test_summary_steps(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        summary = TodaySummary(fixture)
        for step in fixture["steps"]:
            with self.subTest(step=step["name"]):
                summary.apply(step)
                self.assertEqual(summary.view(), step["expect"])

    def test_corrected_chain_stays_on_its_original_tehran_day(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        money = fixture["reads"]["money"]["response"]["data"]["finances"]
        corrected, = money["entries"]["nodes"]
        zone = ZoneInfo(fixture["zone"])
        previous_day = datetime.fromisoformat(corrected["occurredAt"]).astimezone(zone).date()
        correction_day = datetime.fromisoformat(fixture["correction"]["at"]).astimezone(zone).date()
        self.assertEqual(corrected["businessDate"], previous_day.isoformat())
        self.assertEqual((correction_day - previous_day).days, 1)
        self.assertNotEqual(corrected["entityId"], corrected["effectiveEntryId"])
        self.assertEqual(money["netExpense"], corrected["amount"])
        self.assertEqual(int(corrected["amount"]) - int(fixture["correction"]["previousIrr"]), 1)

    def test_summary_omits_private_fields_and_emits_no_commands(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        summary = TodaySummary(fixture)
        allowed = {"day", "overdue", "due", "slots", "outstandingIrr", "readyDrafts",
                   "incompleteDrafts", "todayNetIrr", "periodNetIrr", "partial", "offline"}
        for step in fixture["steps"]:
            with self.subTest(step=step["name"]):
                self.assertIsNone(summary.apply(step))
                view = summary.view()
                if view is not None:
                    self.assertEqual(view.keys(), allowed)
                    self.assertNotIn(fixture["unrelatedPrivateData"]["journal"], json.dumps(view))
                    self.assertNotIn(fixture["unrelatedPrivateData"]["paymentCommand"], json.dumps(view))
