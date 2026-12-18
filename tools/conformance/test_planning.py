"""Planning wire acceptance for schema 1."""
import unittest

from test_contracts import validator
from test_ledger import command, uid


class PlanningContracts(unittest.TestCase):
    def test_calendar_and_reminder_shapes(self):
        check = validator("Command")
        series = dict(title="تماس", dueDate="2024-09-21", frequency="monthly",
                      calendar="persian", endsOn="2025-04-20")
        check.validate(command("CreateRecurringTask", series))
        self.assertFalse(check.is_valid(command("CreateRecurringTask", dict(series, reminderMinutes=10))))
        timed = dict(series, dueTime="09:00", timeZone="Asia/Tehran")
        check.validate(command("CreateRecurringTask", dict(timed, reminderMinutes=-1)))
        self.assertFalse(check.is_valid(command("CreateRecurringTask", dict(timed, interval=0))))
        self.assertFalse(check.is_valid(command("MoveOccurrence", dict(plannedDate="2024-09-23",
                                                                       plannedTime="09:00"), "1")))
        check.validate(command("SetReminder", dict(reminderMinutes=0), "1"))
        check.validate(command("ExtendRecurrence", dict(endsOn="2025-06-30"), "1"))
        validator("Change").validate(dict(kind="reminder", id=uid(2), version="1", action="upsert",
                                          value=dict(occurrenceId=uid(3), state="scheduled", channel="inApp",
                                                     triggerAt="2026-12-17T05:20:00Z", minutesBefore=10)))
