"""Shared executable acceptance examples. Run from the repository root."""
import copy
import json
import unittest
from collections import Counter
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


API = read("docs/20-openapi.json")
REF = read("docs/39-confirmation-cases.json")
GUEST = read("tests/fixtures/guest.json")


def validator(name):
    schema = {"$ref": f"#/components/schemas/{name}", "components": API["components"]}
    return Draft202012Validator(schema, format_checker=FormatChecker())


def money(text, unit):
    if unit is None:
        return "ambiguous"
    import re
    value = text.strip().replace("٬", ",")
    if not re.fullmatch(r"(?:[0-9۰-۹٠-٩]+|[0-9۰-۹٠-٩]{1,3}(?:,[0-9۰-۹٠-٩]{3})+)", value):
        return "invalid"
    amount = int(value.replace(",", "")) * (10 if unit == "toman" else 1)
    if amount > 2**63 - 1:
        return "overflow"
    return str(amount) if amount else "invalid"


class Contracts(unittest.TestCase):
    def test_money(self):
        for case in REF["localInput"]:
            with self.subTest(case=case):
                self.assertEqual(money(case["text"], case["unit"]), case.get("irr", case.get("expect")))

    def test_shared_local_reference(self):
        path = read("docs/32-physical-path.json")
        capture = path["steps"][0]["push"]["commands"][0]["payload"]
        self.assertEqual(GUEST["cases"][0]["text"], capture["text"])
        self.assertEqual(GUEST["capturedAt"], capture["capturedAt"])
        self.assertEqual(GUEST["timeZone"], capture["timeZone"])
        exp = GUEST["expected"]
        self.assertEqual(exp["amountIrr"], money(GUEST["amountText"], GUEST["unit"]))
        rows = path["changes"]["batches"][2]["changes"]
        counts = Counter(row["kind"] for row in rows)
        for key, kind in [("entries", "entry"), ("postings", "posting"), ("tasks", "task"),
                          ("occurrences", "occurrence"), ("consumedItems", "draft_use")]:
            self.assertEqual(counts[kind], exp[key])
        for row in rows:
            v = row["value"]
            if row["kind"] == "posting":
                self.assertEqual(v["amount"], exp[v["side"] + "Irr"])
            elif row["kind"] == "task":
                self.assertEqual(v["title"], GUEST["cases"][0]["taskTitle"])
                for key in ("dueDate", "dueTime"):
                    self.assertEqual(v[key], exp[key])
            elif row["kind"] == "entry":
                self.assertEqual(v["businessDate"], exp["businessDate"])

    def test_closed_shapes(self):
        bad = copy.deepcopy(REF["branches"]["group"][1]["push"])
        bad["commands"][0]["payload"]["untrusted"] = True
        self.assertFalse(validator("Push").is_valid(bad))
        bad = copy.deepcopy(REF["branches"]["group"][1]["push"])
        bad["commands"][0]["warnings"][0]["untrusted"] = True
        self.assertFalse(validator("Push").is_valid(bad))

    def test_receipt_sequences(self):
        validator("Snapshot").validate(REF["seed"])
        for name, steps in REF["branches"].items():
            with self.subTest(branch=name):
                revision = int(REF["seed"]["asOfRevision"])
                seen, used, batches = {}, {}, 0
                expected = REF["expected"][name]
                replay = None
                for step in REF["common"] + steps:
                    if "externalRevision" in step:
                        revision += 1
                        self.assertEqual(str(revision), step["externalRevision"])
                        continue
                    req, res = step["push"], step["receipt"]
                    validator("Push").validate(req)
                    validator("Result").validate(res)
                    cmd, = req["commands"]
                    op = cmd["operationId"]
                    self.assertEqual(op, res["operationId"])
                    if op in seen:
                        self.assertEqual(step, seen[op])
                        replay = op
                        continue
                    seen[op] = step
                    if res["status"] == "needsConfirmation":
                        self.assertNotIn("revision", res)
                        self.assertEqual(res["warning"]["observedRevision"], str(revision))
                        if cmd.get("warnings"):
                            self.assertEqual(cmd["warnings"][0]["observedRevision"], expected["rejectedObservation"])
                        continue
                    self.assertEqual(res["status"], "accepted")
                    if cmd["type"] == "ConfirmDraftItems":
                        items = cmd["payload"]["items"]
                        for item in items:
                            self.assertNotIn(item["itemId"], used)
                            used[item["itemId"]] = str(revision + 1)
                        if any(t["kind"] == "ledger_account" for t in cmd["payload"]["targets"]):
                            self.assertEqual(cmd["warnings"][0]["observedRevision"], str(revision))
                        batches += 1
                    revision += 1
                    self.assertEqual(str(revision), res["revision"])
                self.assertEqual(batches, expected["newBatches"])
                self.assertEqual(replay, expected.get("replay"))
                self.assertEqual(str(revision), expected["lastRevision"])
                self.assertEqual(len(used), REF["invariant"]["consumedItems"])
                if name == "separate":
                    for row in read("docs/32-physical-path.json")["changes"]["batches"][0]["changes"]:
                        if row["kind"] == "draft_item":
                            key = "taskConsumedAt" if row["value"]["intent"] == "CreateTask" else "expenseConsumedAt"
                            self.assertEqual(used[row["id"]], expected[key])


if __name__ == "__main__":
    unittest.main()
