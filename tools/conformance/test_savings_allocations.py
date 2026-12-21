"""Independently replay synthetic posted savings and ledger allocations."""
import unittest
from collections import defaultdict

from test_contracts import read


class SavingsAllocations(unittest.TestCase):
    def test_signed_correction_and_rejected_mutations(self):
        fixture = read("tests/fixtures/savings_allocations.json")
        goal = fixture["goal"]
        self.assertEqual(1_000_000, goal["target_irr"])
        accounts = fixture["accounts"]
        postings = {}
        allocations = defaultdict(int)
        income = 0

        for step in fixture["steps"]:
            with self.subTest(step=step["name"]):
                if "entry" in step:
                    entry = step["entry"]
                    lines = entry["lines"]
                    self.assertEqual(0, sum(line["signed_irr"] for line in lines))
                    if "reverses" in entry:
                        self.assertEqual(len(entry["reverses"]), len(lines))
                        for original, line in zip(entry["reverses"], lines, strict=True):
                            self.assertEqual(postings[original]["account"], line["account"])
                            self.assertEqual(-postings[original]["signed_irr"], line["signed_irr"])
                    for line in lines:
                        self.assertNotIn(line["id"], postings)
                        postings[line["id"]] = dict(line, workspace=entry["workspace"])
                        if accounts[line["account"]] == "income":
                            income -= line["signed_irr"]

                outcome = "posted"
                if "allocation" in step:
                    allocation = step["allocation"]
                    posting = postings[allocation["posting"]]
                    amount = allocation["signed_irr"]
                    used = allocations.get(allocation["posting"], 0)
                    if allocation["workspace"] != goal["workspace"] or posting["workspace"] != goal["workspace"]:
                        outcome = "workspace"
                    elif posting["account"] != goal["account"] or amount * posting["signed_irr"] <= 0:
                        outcome = "line"
                    elif abs(used + amount) > abs(posting["signed_irr"]):
                        outcome = "capacity"
                    elif used:
                        outcome = "duplicate"
                    else:
                        allocations[allocation["posting"]] = amount
                if "manual_irr" in step:
                    self.assertGreater(step["manual_irr"], 0)
                    if goal["source"] == "finance":
                        outcome = "manual"
                expected = step["expect"]
                self.assertEqual(expected["outcome"], outcome)
                progress = sum(allocations.values())
                self.assertEqual(expected["progress_irr"], progress)
                self.assertEqual(expected["progress_percent"] * goal["target_irr"], progress * 100)
                self.assertEqual(expected["income_irr"], income)
