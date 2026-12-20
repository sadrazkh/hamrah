"""Replay synthetic assistant review decisions before the runtime supports them."""
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "tests/fixtures/cloud/assistant-changes.json"
ACTIONS = {
    "revise": ("draft", "ReviseDraftItem"),
    "dismiss": ("draft", "DismissDraftItem"),
    "trash": ("task", "TrashTask"),
    "correct": ("entry", "CorrectEntry"),
}


def preview(case, records, selection_limit):
    picked = case["picked"]
    target_kind, effect = ACTIONS[case["action"]]
    state = {"state": "rephrase", "effects": []}
    if len(picked) > selection_limit or len(picked) != len(set(picked)):
        return state
    if not picked:
        return {"state": "choose", "field": "record", "effects": []}
    if any(key not in case["choices"] or records.get(key, {}).get("kind") != target_kind
           for key in picked):
        return state
    if field := case.get("missing"):
        return {"state": "clarify", "field": field, "effects": []}
    if "approved" not in case:
        return {"state": "preview", "effects": []}
    if case["approved"] != {key: records[key]["version"] for key in picked}:
        return {"state": "refresh", "effects": []}
    return {"state": "applied", "effects": [f"{effect}:{key}" for key in picked]}


class AssistantChangeTraces(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_text(encoding="utf-8-sig"))
        self.records = {record["id"]: record for record in self.fixture["records"]}

    def test_bilingual_review_traces(self):
        self.assertEqual(len(self.records), len(self.fixture["records"]))
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                for field in ("text", "prompt", "reply"):
                    if field in case:
                        self.assertEqual(set(case[field]), {"en", "fa-IR"})
                        self.assertTrue(all(value.strip() for value in case[field].values()))
                decision = preview(case, self.records, self.fixture["selectionLimit"])
                self.assertEqual(decision, case["expected"])
                if decision["state"] in {"choose", "clarify", "rephrase"}:
                    self.assertIn("prompt", case)
                    self.assertIn("reply", case)

    def test_approval_preserves_siblings_and_requires_exact_selection(self):
        cases = {case["id"]: case for case in self.fixture["cases"]}
        single = cases["dismiss-only-selected-draft"]
        decision = preview(single, self.records, self.fixture["selectionLimit"])
        self.assertEqual(decision["effects"], ["DismissDraftItem:draft-expense"])
        removed = {effect.split(":", 1)[1] for effect in decision["effects"]}
        self.assertEqual(removed & {"draft-time", "entry-cafe", "entry-taxi"}, set())
        group = cases["multi-selection"]
        for altered in (
            {**group, "picked": ["draft-expense", "draft-expense"]},
            {**group, "approved": {"draft-time": "2"}},
            {**group, "approved": {**group["approved"], "entry-cafe": "4"}},
            {**group, "picked": ["draft-time", "entry-cafe"]},
        ):
            with self.subTest(altered=altered):
                self.assertEqual(preview(altered, self.records, self.fixture["selectionLimit"])["effects"], [])
