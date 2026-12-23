import unittest

from restore_reconciliation import Entry, reconcile
from test_restore_evidence import samples


def pair(owner, operation):
    return [Entry(owner, operation, "prepare"), Entry(owner, operation, "outcome", "applied")]


class ReconciliationTests(unittest.TestCase):
    def setUp(self):
        self.reports = samples()
        for report in self.reports:
            report.update(reconciliation_expected=1, reconciliation_applied=1)
        self.expected = {"recent": pair("alpha", "a"), "oldest": pair("beta", "b")}

    def test_order_of_targets_and_idempotent_replays(self):
        applied = dict(self.expected, recent=self.expected["recent"] * 2)
        self.assertEqual(reconcile(self.reports[::-1], self.expected, applied), ())

    def test_equal_counts_do_not_mask_swaps(self):
        applied = dict(self.expected, recent=pair("beta", "a"))
        self.assertEqual(reconcile(self.reports, self.expected, applied), ("recent.identity",))
        swapped = dict(zip(self.expected, reversed(list(self.expected.values()))))
        self.assertEqual(reconcile(self.reports, self.expected, swapped),
                         ("oldest.identity", "recent.identity"))

    def test_incomplete_or_conflicting_sequences_fail_even_if_identical(self):
        entries = self.expected["recent"]
        for bad in (entries[:1], entries[1:], entries[::-1], [],
                    entries + [Entry("alpha", "a", "outcome", "cancelled")],
                    entries + pair("gamma", "a")):
            broken = dict(self.expected, recent=bad)
            self.assertTrue(reconcile(self.reports, broken, broken))

    def test_duplicate_or_missing_target(self):
        self.assertEqual(reconcile(self.reports[:1] * 2, self.expected, self.expected), ("invalid_reports",))
        self.assertEqual(reconcile(self.reports, {}, self.expected), ("invalid_targets",))

    def test_timing_and_identity_findings_survive_together(self):
        slow = samples(elapsed=14401, loss=901, lag=900)
        findings = reconcile(slow, self.expected, dict(self.expected, recent=[]))
        for code in ("recent.rto", "recent.rpo", "recent.archive_breach", "recent.identity",
                     "recent.count"):
            self.assertIn(code, findings)
        self.assertNotIn("alpha", str(findings))
