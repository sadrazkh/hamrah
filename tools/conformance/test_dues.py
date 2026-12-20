import unittest

from test_contracts import validator
from test_ledger import command, uid


class DuesContract(unittest.TestCase):
    def test_schedule_and_settlement(self):
        check = validator("Command")
        plan = dict(kind="check", title="Example", amount="100", currency="IRR",
                    first="2028-02-29", count="1", missing="last")
        check.validate(command("ScheduleDues", plan))
        self.assertFalse(check.is_valid(command("ScheduleDues", dict(plan, count="2"))))
        check.validate(command("CancelDue", {}, "1"))
        payment = dict(accountId=uid(3), categoryId=uid(4), amount="100",
                       currency="IRR", occurredAt="2028-01-03T11:00:00Z", timeZone="Asia/Tehran")
        check.validate(command("SettleDue", payment, "1"))
        self.assertFalse(check.is_valid(command("SettleDue", payment)))
        self.assertFalse(check.is_valid(command("SettleDue", dict(payment, amount="0"), "1")))
