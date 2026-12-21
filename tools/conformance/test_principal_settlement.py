"""Check synthetic double-entry principal settlement vectors."""
from collections import Counter
import json
from pathlib import Path
import re
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/principal_settlement.json"


class PrincipalTrace:
    """Derive balances from posting lines, independent of expected snapshots."""

    def __init__(self, case):
        self.accounts = case["accounts"]
        self.principal = case["principalAccount"]
        self.version = 0
        self.movements = {account: 0 for account in self.accounts}
        self.posted = {}
        self.reversed = set()

    def balance(self, account):
        amount = self.movements[account]
        return -amount if self.accounts[account] in {"liability", "income"} else amount

    def snapshot(self, result):
        return {
            "result": result,
            "version": str(self.version),
            "outstandingIrr": str(self.balance(self.principal)),
            "cashIrr": str(self.balance("cash")),
            "incomeIrr": str(sum(self.balance(key) for key in self.accounts if self.accounts[key] == "income")),
            "expenseIrr": str(sum(self.balance(key) for key in self.accounts if self.accounts[key] == "expense")),
            "posted": len(self.posted),
        }

    def apply(self, step):
        kind = step["kind"]
        lines = step["lines"]
        principal = int(step.get("principalIrr", "0"))
        if step["version"] != str(self.version):
            assert not lines
            return "stale"
        if kind == "pendingCheck":
            assert not lines
            return "pending"
        if kind == "settle" and principal > self.balance(self.principal):
            assert not lines
            return "overpayment"

        signed = {"debit": 1, "credit": -1}
        totals = Counter()
        for row in lines:
            assert type(row["irr"]) is str and re.fullmatch(r"[1-9][0-9]*", row["irr"])
            assert row["account"] in self.accounts
            totals[row["account"]] += signed[row["side"]] * int(row["irr"])
        assert len(totals) >= 2 and sum(totals.values()) == 0

        normal_sign = -1 if self.accounts[self.principal] == "liability" else 1
        principal_movement = totals[self.principal] * normal_sign
        if kind == "open":
            assert self.version == 0 and principal > 0 and principal_movement == principal
        elif kind == "settle":
            assert principal > 0 and principal_movement == -principal
        elif kind == "reverse":
            original = step["reverses"]
            assert original not in self.reversed
            reverse_lines = Counter(
                (line["account"], "debit" if line["side"] == "credit" else "credit", line["irr"])
                for line in self.posted[original]
            )
            assert Counter((line["account"], line["side"], line["irr"]) for line in lines) == reverse_lines
            self.reversed.add(original)
        else:
            raise ValueError(f"Unknown synthetic event {kind}")

        if kind in {"open", "settle"}:
            assert sum(totals[key] for key in self.accounts if self.accounts[key] == "income") == 0
            assert totals["fee-expense"] == int(step.get("feeIrr", "0"))
            assert totals["interest-expense"] == int(step.get("interestIrr", "0"))
            assert sum(totals[key] for key in self.accounts if self.accounts[key] == "expense") == (
                totals["fee-expense"] + totals["interest-expense"]
            )

        assert step["id"] not in self.posted
        self.posted[step["id"]] = lines
        for key in totals:
            self.movements[key] += totals[key]
        self.version += 1
        return "posted"


class PrincipalSettlementTests(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_settlement_traces(self):
        for case in self.fixture:
            trace = PrincipalTrace(case)
            for step in case["steps"]:
                with self.subTest(case=case["id"], step=step["id"]):
                    result = trace.apply(step)
                    self.assertEqual(trace.snapshot(result), step["expected"])
