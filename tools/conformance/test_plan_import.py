"""Replay synthetic, explicitly reviewed payment-plan dependencies."""
from copy import deepcopy
from datetime import date
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/plan_import.json"


def preview(manifest, roots):
    available = set()
    seen = set()
    order = []
    for row in manifest:
        source = row["source"]
        if not source or source in seen:
            return None
        seen.add(source)
        if row["kind"] == "plan":
            available.add(source)
        elif row["kind"] == "slot":
            if row["plan"] not in available or row["state"] not in {"open", "cancelled", "paid"}:
                return None
            try:
                if date.fromisoformat(row["date"]).isoformat() != row["date"]:
                    return None
            except ValueError:
                return None
            payment = row.get("paymentRoot")
            if row["state"] == "paid":
                if payment not in roots:
                    return None
            elif payment is not None:
                return None
        else:
            return None
        order.append((source, row["target"]))
    return order


class PlanImportTests(unittest.TestCase):
    def setUp(self):
        fixture = json.loads(FIXTURE.read_bytes())
        self.rows = fixture["manifest"]
        self.roots = fixture["roots"]
        self.expected = [tuple(item) for item in fixture["expected"]]

    def test_order_and_interrupted_review_reuse_the_same_source_mappings(self):
        initial = deepcopy(self.rows)
        attempt = preview(self.rows, self.roots)
        self.assertEqual(self.expected, attempt)
        # Discard the interrupted preview result and compute again from the same source.
        attempt.clear()
        self.assertEqual(initial, self.rows)
        self.assertEqual(self.expected, preview(self.rows, self.roots))

    def test_invalid_dependencies_and_second_mapping_do_not_change_source(self):
        duplicate = dict(self.rows[1], target="another-target")
        for manifest, roots in (
            (self.rows, []),
            ([self.rows[1], self.rows[0], *self.rows[2:]], self.roots),
            ([*self.rows, duplicate], self.roots),
            ([*self.rows[:-1], dict(self.rows[-1], date="2028-02-30")], self.roots),
        ):
            with self.subTest(manifest=manifest, roots=roots):
                before = deepcopy(manifest)
                self.assertIsNone(preview(manifest, roots))
                self.assertEqual(before, manifest)
