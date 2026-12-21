"""Compare synthetic review outcomes by normalizing only channel identifiers."""
from copy import deepcopy
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/channel_parity.json"


def normalize(trace):
    aliases = trace["aliases"]
    if len(set(aliases.values())) != len(aliases):
        raise ValueError("Ambiguous alias")
    outcome = deepcopy(trace["outcome"])
    for field in ("task", "correction"):
        outcome[field] = aliases[outcome[field]]
    for field in ("openAfterTask", "unpaid"):
        outcome[field] = [aliases[value] for value in outcome[field]]
    outcome["receipts"] = [
        {**receipt, "id": aliases[receipt["id"]], "effect": aliases[receipt["effect"]]}
        for receipt in outcome["receipts"]
    ]
    return outcome


class SyntheticChannelParityTests(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_bytes())

    def test_four_channels_converge(self):
        self.assertIs(self.fixture["synthetic"], True)
        traces = self.fixture["channels"]
        self.assertCountEqual([row["channel"] for row in traces], ["web", "android", "bot", "mini-app"])
        for row in traces:
            with self.subTest(channel=row["channel"]):
                self.assertEqual(self.fixture["expected"], normalize(row))

    def test_semantic_differences_survive_normalization(self):
        original = self.fixture["channels"][0]
        for field, replacement in {
            "totalIrr": "125002", "reminder": "2028-04-04T08:49:00+03:30",
            "receipts": original["outcome"]["receipts"] * 2,
            "openAfterTask": [], "unpaid": [],
        }.items():
            with self.subTest(field=field):
                changed = dict(original, outcome=dict(original["outcome"], **{field: replacement}))
                self.assertNotEqual(self.fixture["expected"], normalize(changed))
