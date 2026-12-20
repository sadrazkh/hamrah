"""D1 and D2 shared client records. Server-generated IDs are synthetic stand-ins."""
from datetime import date, datetime, timedelta, timezone
import unittest

from test_contracts import read, validator


EXAMPLES = read("tests/fixtures/cloud/planner.json")


class PlannerExamples(unittest.TestCase):
    def test_weekly_schedule_preserves_occurrences_and_default_reminder(self):
        series = EXAMPLES["series"]
        create = series["command"]
        validator("Command").validate(create)
        change = validator("Change")
        for record in series["changes"]:
            change.validate(record)
        task, rule, *records = series["changes"]
        self.assertEqual(task["id"], create["entityId"])
        self.assertEqual(rule["id"], task["value"]["ruleId"])
        self.assertNotIn("reminderMinutes", create["payload"])
        self.assertEqual(10, task["value"]["reminderMinutes"])
        slots = {r["id"]: r["value"] for r in records if r["kind"] == "occurrence"}
        reminders = [r["value"] for r in records if r["kind"] == "reminder"]
        self.assertCountEqual(slots.keys(), [r["occurrenceId"] for r in reminders])
        first = date.fromisoformat(create["payload"]["dueDate"])
        last = date.fromisoformat(create["payload"]["endsOn"])
        self.assertEqual(timedelta(weeks=1), last - first)
        self.assertCountEqual([first, last], [date.fromisoformat(s["plannedDate"]) for s in slots.values()])
        tehran = timezone(timedelta(hours=3, minutes=30))  # Fixed for both dates in this fixture.
        for reminder in reminders:
            slot = slots[reminder["occurrenceId"]]
            self.assertEqual(task["id"], slot["taskId"])
            self.assertEqual(slot["plannedDate"], slot["slotKey"])
            start = datetime.fromisoformat(slot["plannedDate"] + "T" + slot["plannedTime"]).replace(tzinfo=tehran)
            self.assertEqual(start - timedelta(minutes=10), datetime.fromisoformat(reminder["triggerAt"]))

    def test_task_approval_does_not_consume_the_ambiguous_expense(self):
        case = EXAMPLES["assistant"]
        schema = validator("Command")
        commands = [case[name] for name in ("capture", "confirmTask", "revise", "confirmExpense")]
        for command in commands:
            schema.validate(command)
        self.assertEqual(4, len({cmd["operationId"] for cmd in commands}))
        capture, task, revise, expense = commands
        self.assertFalse(capture["payload"]["allowExternalProcessing"])
        purchase, call = case["drafts"]
        calendar = case["calendar"]
        self.assertEqual(EXAMPLES["series"]["changes"][-1], calendar)
        category = case["category"]
        for row in (call, purchase, calendar, category):
            validator("Change").validate(row)
        for item, approval in ((call, task), (purchase, expense)):
            self.assertEqual(capture["entityId"], item["value"]["captureId"])
            self.assertEqual(capture["entityId"], approval["entityId"])
            self.assertEqual([item["id"]], [i["itemId"] for i in approval["payload"]["items"]])
        self.assertEqual("ready", call["value"]["state"])
        self.assertEqual(call["version"], task["payload"]["items"][0]["version"])
        self.assertEqual([{k: calendar[k] for k in ("kind", "id", "version")}], task["payload"]["targets"])
        self.assertEqual(["amount"], purchase["value"]["missing"])
        fields = purchase["value"]["payload"]
        self.assertNotIn("amount", fields)
        self.assertEqual(purchase["id"], revise["entityId"])
        self.assertEqual(purchase["version"], revise["baseVersion"])
        self.assertEqual(str(int(revise["baseVersion"]) + 1), expense["payload"]["items"][0]["version"])
        self.assertEqual(fields["categoryId"], category["id"])
        self.assertCountEqual([("ledger_account", fields["accountId"]), ("category", category["id"]),
                               ("ledger_account", category["value"]["accountId"])],
                              [(t["kind"], t["id"]) for t in expense["payload"]["targets"]])
