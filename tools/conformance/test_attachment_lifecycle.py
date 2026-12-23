"""D-015 synthetic lifecycle examples with arbitrary ticks and label-only state."""

from collections.abc import Callable
from dataclasses import dataclass, field
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/attachment_lifecycle.json"


@dataclass
class Operation:
    clock: Callable[[], int]
    max_bytes: int
    source_ticks: int
    result_ticks: int
    deadlines: dict[str, int] = field(default_factory=dict, init=False)
    pending: str | None = field(default=None, init=False)
    started: bool = field(default=False, init=False)

    def start(self, label, size, approval):
        if self.started or not label or approval != label or not 0 < size <= self.max_bytes:
            return False
        self.started = True
        self.pending = label
        self.deadlines["source"] = self.clock() + self.source_ticks
        return True

    def expire(self, now):
        self.deadlines = {name: end for name, end in self.deadlines.items() if end > now}
        if "source" not in self.deadlines:
            self.pending = None

    def complete(self, label):
        now = self.clock()
        self.expire(now)
        if self.pending is None or label != self.pending:
            return False
        self.pending = None
        self.deadlines["result"] = now + self.result_ticks
        return True

    def visible(self):
        self.expire(self.clock())
        return list(self.deadlines)

    def cancel(self):
        self.pending = None
        self.deadlines.clear()


class LifecycleTest(unittest.TestCase):
    def test_expiry_orders_and_exact_boundaries(self):
        cases = json.loads(FIXTURE.read_text(encoding="utf-8"))
        self.assertEqual([case["label"] for case in cases], ["source-first", "result-first"])
        for case in cases:
            with self.subTest(case=case["label"]):
                now = 0
                operation = Operation(lambda: now, **case["limits"])
                self.assertTrue(operation.start("one", case["limits"]["max_bytes"], "one"))
                now = case["completion"]
                self.assertTrue(operation.complete("one"))
                for now, expected in case["observations"]:
                    self.assertEqual(operation.visible(), expected)
                    self.assertFalse(operation.complete("one"))
                    self.assertEqual(operation.visible(), expected)

    def test_processor_opt_in_is_scoped_to_one_operation(self):
        for approval in (None, "other"):
            operation = Operation(lambda: 0, 10, 2, 3)
            self.assertFalse(operation.start("one", 2, approval))
            self.assertFalse(operation.complete("one"))
            self.assertEqual(operation.visible(), [])

    def test_size_rejected_before_start(self):
        operation = Operation(lambda: 0, 10, 2, 3)
        self.assertFalse(operation.start("one", 11, "one"))
        self.assertFalse(operation.complete("one"))
        self.assertEqual(operation.visible(), [])

    def test_cancel_during_processing_or_after_extraction(self):
        for extracted in (False, True):
            operation = Operation(lambda: 0, 10, 2, 3)
            self.assertTrue(operation.start("one", 7, "one"))
            self.assertFalse(operation.complete("other"))
            if extracted:
                self.assertTrue(operation.complete("one"))
            operation.cancel()
            operation.cancel()
            self.assertFalse(operation.complete("one"))
            self.assertFalse(operation.start("one", 7, "one"))
            self.assertEqual(operation.visible(), [])

    def test_interrupted_work_reaped_even_without_completion(self):
        now = 0
        operation = Operation(lambda: now, 10, 2, 3)
        self.assertTrue(operation.start("one", 7, "one"))
        self.assertEqual(operation.visible(), ["source"])
        now = 2
        self.assertFalse(operation.complete("one"))
        self.assertEqual(operation.visible(), [])
        now = 5
        self.assertFalse(operation.complete("one"))
        self.assertEqual(operation.visible(), [])
