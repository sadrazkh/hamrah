"""Planning wire acceptance for schema 1."""
import unittest

from test_contracts import validator
from test_ledger import command, uid


class PlanningContracts(unittest.TestCase):
    def test_trash_contract(self):
        check = validator("Command")
        check.validate(command("TrashTask", dict(calendarVersion="0"), "1"))
        self.assertFalse(check.is_valid(command("TrashTask", {}, "1")))
        for kind in ("RestoreTask", "PurgeTask"):
            check.validate(command(kind, {}, "2"))
            self.assertFalse(check.is_valid(command(kind, dict(force=True), "2")))
        validator("TrashPage").validate(dict(items=[dict(taskId=uid(2), title="Call", version="2",
                                                         deletedAt="2026-01-01T10:00:00Z",
                                                         expiresAt="2026-01-31T10:00:00Z")], nextAfter=None))
        delete = dict(kind="task", id=uid(2), version="2", action="delete")
        validator("Change").validate(delete)
        self.assertFalse(validator("Change").is_valid(dict(delete, value=None)))

    def test_schedule_review_targets(self):
        check = validator("Command")
        interval = dict(startAt="2026-12-17T10:00:00Z", endAt="2026-12-17T11:00:00Z")
        block = dict(interval, title="Call", timeZone="Asia/Tehran")
        check.validate(command("CreateBlock", block))
        self.assertFalse(check.is_valid(command("CreateBlock", dict(block, occurrenceId=uid(3)))))
        move = dict(interval, blockId=uid(4), version="1")
        check.validate(command("ProposeMoves", dict(calendarVersion="1", moves=[move])))
        check.validate(command("ApplyProposal", dict(calendarVersion="1",
                                                     targets=[dict(kind="block", id=uid(4), version="1")]), "1"))
        self.assertFalse(check.is_valid(command("ApplyProposal", dict(calendarVersion="1", targets=[]), "1")))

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
