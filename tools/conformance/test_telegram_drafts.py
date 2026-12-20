"""Replay the private Telegram draft-card contract without a bot or database."""
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
TRACES = json.loads((ROOT / "tests/fixtures/cloud/telegram-drafts.json").read_text(encoding="utf-8"))


def snapshot(items):
    states = []
    for kind, (version, amount) in items.items():
        state = "missing" if kind == "expense" and amount is None else "ready"
        suffix = f":{amount}" if amount is not None else ""
        states.append(f"{kind}:{version}:{state}{suffix}")
    return states


def render(locale, items, capture):
    """Card fields are allowlisted independently of the input record."""
    for kind, (version, amount) in items.items():
        card = {
            "item": kind,
            "version": str(version),
            "title": capture[f"{kind}Title"],
            "actions": ["confirm", "cancel"],
        }
        if kind == "expense" and amount is None:
            card["prompt"] = {"en": "Choose a unit or type the amount with its unit.",
                              "fa-IR": "واحد را انتخاب کنید یا مبلغ را با واحد بنویسید."}[locale]
            card["actions"] = ["choice", "freeText", "cancel"]
            card["choices"] = capture["choices"]
        elif kind == "expense":
            card["amountIrr"] = amount
            card["actions"].insert(0, "freeText")
        yield card


def apply(step, items, trace):
    action = step["action"]
    if action == "preview":
        return "shown", []
    kind = step["item"]
    if kind not in items or str(items[kind][0]) != step["version"]:
        return "stale", []
    version, amount = items[kind]
    if action == "confirm":
        if kind == "expense" and amount is None:
            return "unresolved", []
        del items[kind]
        return "accepted", ["CreateTask" if kind == "task" else f"RecordExpense:{amount}"]
    if action == "cancel":
        del items[kind]
        return "accepted", []
    if kind == "expense" and action == "choice" and amount is None:
        amount = trace["choices"][step["choice"]]["amountIrr"]
    elif kind == "expense" and action == "freeText":
        amount = trace["correction"]["amountIrr"]
    else:
        raise ValueError(f"Unsupported fixture action {action} for {kind}")
    items[kind] = (version + 1, amount)
    return "accepted", []


class TelegramDraftContracts(unittest.TestCase):
    def test_bilingual_review_traces(self):
        self.assertEqual({trace["locale"] for trace in TRACES}, {"fa-IR", "en"})
        for trace in TRACES:
            items = {"task": (1, None), "expense": (1, None)}
            for step in trace["steps"]:
                with self.subTest(locale=trace["locale"], action=step["action"],
                                  version=step.get("version")):
                    self.assertEqual(apply(step, items, trace), (step["result"], step["effects"]))
                    self.assertEqual(snapshot(items), step["items"])

    def test_card_discloses_only_review_fields(self):
        for trace in TRACES:
            with self.subTest(locale=trace["locale"]):
                capture = {**trace, "journal": "Synthetic journal marker",
                           "note": "Synthetic note marker"}
                task, expense = render(trace["locale"], {"task": (1, None), "expense": (1, None)},
                                       capture)
                self.assertEqual(task, {"item": "task", "version": "1", "title": trace["taskTitle"],
                                        "actions": ["confirm", "cancel"]})
                self.assertEqual(expense.keys(),
                                 {"item", "version", "title", "actions", "prompt", "choices"})
                self.assertEqual(expense["title"], trace["expenseTitle"])
                self.assertEqual(expense["actions"], ["choice", "freeText", "cancel"])
                self.assertNotEqual(trace["correction"]["text"], "")
                for choice in expense["choices"]:
                    self.assertEqual(choice.keys(), {"label", "amountIrr"})
                    self.assertRegex(choice["amountIrr"], re.compile(r"^[1-9][0-9]*$"))
                for excluded in (capture["journal"], capture["note"], capture["source"]):
                    self.assertNotIn(excluded, json.dumps([task, expense], ensure_ascii=False))
