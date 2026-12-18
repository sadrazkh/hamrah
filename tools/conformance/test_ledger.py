"""Schema-1 finance examples for a connected client."""
import unittest
from uuid import UUID

from test_contracts import validator


def uid(n):
    return str(UUID(int=n, version=4))


def command(name, payload, version=None):
    return dict(type=name, payload=payload, operationId=uid(1), entityId=uid(2), baseVersion=version)


class LedgerContracts(unittest.TestCase):
    def test_account_policy_and_opening(self):
        check = validator("Command")
        account = dict(name="کیف پول", kind="cash", currency="IRR")
        check.validate(command("CreateAccount", account))
        opening = dict(openingDate="2026-01-01", openingAmount="0")
        check.validate(command("CreateAccount", dict(account, **opening)))
        self.assertFalse(check.is_valid(command("CreateAccount", dict(account, openingAmount="0"))))
        self.assertFalse(check.is_valid(command("CreateAccount", dict(account, kind="income", **opening))))
        policy = dict(negativePolicy="block", unknownPolicy="warn")
        check.validate(command("SetBalancePolicy", policy, "1"))
        self.assertFalse(check.is_valid(command("SetBalancePolicy", policy)))

    def test_closed_ledger_commands(self):
        check = validator("Command")
        money = dict(amount="2500000", currency="IRR", occurredAt="2026-01-02T10:00:00+03:30",
                     timeZone="Asia/Tehran")
        for kind in ("RecordExpense", "RecordIncome"):
            check.validate(command(kind, dict(money, accountId=uid(3), categoryId=uid(4))))
        transfer = dict(money, fromAccountId=uid(3), toAccountId=uid(4), fee="20000")
        self.assertFalse(check.is_valid(command("Transfer", transfer)))
        check.validate(command("Transfer", dict(transfer, feeCategoryId=uid(5))))
        for action in ("lend", "collect", "borrow", "repay"):
            check.validate(command("RecordPrincipal", dict(money, accountId=uid(3),
                                                          principalAccountId=uid(4), action=action)))
        check.validate(command("CancelEntry", dict(effectiveEntryId=uid(2)), "1"))
        self.assertFalse(check.is_valid(command("CancelEntry", dict(effectiveEntryId=uid(2), amount="1"), "1")))
        self.assertFalse(check.is_valid(command("RecordExpense", dict(money, accountId=uid(3),
                                                                    categoryId=uid(4), amount=1.5))))
