"""Replay synthetic confirmation expectations without Telegram or a database."""
import json
from pathlib import Path
import unittest


FIXTURES = Path(__file__).resolve().parents[2] / "tests/fixtures/telegram_confirmation.json"


class ReviewTranscript:
    """Track only reviewed selections, committed effects and receipt identities."""

    def __init__(self, trace):
        self.items = {item["id"]: item for item in trace["items"]}
        self.wallet = trace["wallet"]
        self.warnings = trace["warnings"]
        self.displayed = None
        self.offered_warning = None
        self.effects = []
        self.receipts = {}

    def open_selection(self):
        return [[item["id"], item["version"]] for item in self.items.values()]

    def review(self, selection):
        self.displayed = None
        self.offered_warning = None
        selected_ids = {item_id for item_id, _ in selection}
        if (not selection or len(selected_ids) != len(selection) or
                any(item not in self.open_selection() for item in selection)):
            return "stale"
        if len({self.items[item_id]["capture"] for item_id in selected_ids}) != 1:
            return "reviewRequired"
        self.displayed = (selection, self.wallet)
        return "shown"

    def confirm(self, step):
        operation = step["operation"]
        selection = step["selection"]
        acknowledgment = step.get("acknowledgment")
        payload = (selection, self.wallet, acknowledgment)
        if operation in self.receipts:
            saved_payload, saved_result = self.receipts[operation]
            return saved_result if saved_payload == payload else "operation.reused"

        if self.displayed != (selection, self.wallet):
            return "reviewRequired"
        if any(item not in self.open_selection() for item in selection):
            return "stale"
        items = [self.items[item_id] for item_id, _ in selection]
        has_purchase = any("amountIrr" in item for item in items)
        warning = self.warnings.get(self.wallet) if has_purchase else None
        if acknowledgment is not None and (acknowledgment != warning or
                                          acknowledgment != self.offered_warning):
            return "reviewRequired"
        if warning is not None and acknowledgment is None:
            self.offered_warning = warning
            self.receipts[operation] = (payload, warning)
            return warning

        for item in items:
            item_id = item["id"]
            amount = item.get("amountIrr")
            self.effects.append(f"{item_id}:{amount}:{self.wallet}" if amount else item_id)
            del self.items[item_id]
        self.receipts[operation] = (payload, "accepted")
        self.displayed = None
        self.offered_warning = None
        return "accepted"

    def apply(self, step):
        action = step["action"]
        if action == "review":
            return self.review(step["selection"])
        if action == "wallet":
            self.wallet = step["wallet"]
            self.displayed = None
            self.offered_warning = None
            return "reviewRequired"
        if action == "confirm":
            return self.confirm(step)
        raise ValueError(f"Unknown synthetic action {action}")


class TelegramConfirmationTraceTests(unittest.TestCase):
    def test_bilingual_review_transcripts(self):
        traces = json.loads(FIXTURES.read_text(encoding="utf-8"))
        self.assertEqual({trace["locale"] for trace in traces}, {"en", "fa-IR"})
        for trace in traces:
            items = trace["items"]
            self.assertEqual(len({item["id"] for item in items}), len(items))
            self.assertEqual([item["amountIrr"] for item in items if "amountIrr" in item],
                             ["125000", "125000"])
            for item in items:
                has_persian = any("\u0600" <= char <= "\u06ff" for char in item["label"])
                self.assertEqual(has_persian, trace["locale"] == "fa-IR")
            review = ReviewTranscript(trace)
            for number, step in enumerate(trace["steps"], 1):
                with self.subTest(locale=trace["locale"], step=number, action=step["action"]):
                    self.assertEqual(review.apply(step), step["expect"]["result"])
                    self.assertEqual(review.open_selection(), step["expect"]["open"])
                    self.assertEqual(review.effects, step["expect"]["effects"])
                    self.assertEqual(len(review.receipts), step["expect"]["receipts"])
