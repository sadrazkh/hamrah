"""Exercise synthetic recovery reports against the documented objectives."""
import unittest
from datetime import datetime, timedelta, timezone

from restore_evidence import assess


NOW = datetime(2026, 6, 20, 12, 0, tzinfo=timezone.utc)


def timestamp(value):
    return value.isoformat().replace("+00:00", "Z")


def target(kind, target_at, *, elapsed=14399, loss=899, lag=599):
    return {
        "kind": kind,
        "target_at": timestamp(target_at),
        "recovered_through": timestamp(target_at - timedelta(seconds=loss)),
        "started_at": timestamp(NOW),
        "finished_at": timestamp(NOW + timedelta(seconds=elapsed)),
        "archive_lag_seconds": lag,
        "chain_verified": True,
        "journal_verified": True,
        "reconciliation_expected": 7,
        "reconciliation_applied": 7,
        "debit_total_irr": 250,
        "credit_total_irr": 250,
        "epoch_rotated": True,
        "stale_tickets_invalidated": True,
    }


def samples(**kwargs):
    return [
        target("oldest", NOW - timedelta(days=14)),
        target("recent", NOW - timedelta(minutes=2), **kwargs),
    ]


class RestoreEvidenceTests(unittest.TestCase):
    def test_exact_elapsed_loss_and_archive_boundaries(self):
        for elapsed, rto in [(14399, True), (14400, True), (14401, False)]:
            for loss, rpo in [(899, True), (900, True), (901, False)]:
                with self.subTest(elapsed=elapsed, loss=loss):
                    result = assess(samples(elapsed=elapsed, loss=loss, lag=900))
                    recent = result.targets[1]
                    self.assertEqual((elapsed, loss), (recent.elapsed_seconds, recent.loss_seconds))
                    self.assertEqual((rto, rpo), (recent.rto_met, recent.rpo_met))
                    self.assertTrue(recent.archive_alert)
                    self.assertTrue(recent.archive_breach)
                    self.assertFalse(result.simulation_passed)
        for lag, alert, breach in [(599, False, False), (600, True, False), (899, True, False),
                                   (900, True, True), (901, True, True)]:
            with self.subTest(lag=lag):
                result = assess(samples(lag=lag))
                recent = result.targets[1]
                self.assertEqual((alert, breach), (recent.archive_alert, recent.archive_breach))
                self.assertTrue(recent.rto_met)
                self.assertTrue(recent.rpo_met)
                self.assertEqual(not alert, result.simulation_passed)

    def test_missing_journal_blocks_either_target_and_closure_checks_are_independent(self):
        cases = {
            "journal_verified": "journal",
            "chain_verified": "chain",
            "reconciliation_applied": "reconciliation",
            "credit_total_irr": "ledger",
            "epoch_rotated": "epoch",
            "stale_tickets_invalidated": "invalidation",
        }
        for field, issue in cases.items():
            for index in (0, 1):
                with self.subTest(field=field, target=index):
                    evidence = samples()
                    evidence[index][field] = False if type(evidence[index][field]) is bool else 0
                    result = assess(evidence)
                    self.assertFalse(result.simulation_passed)
                    self.assertIn(issue, result.targets[index].blockers)
        evidence = samples()
        del evidence[0]["journal_verified"]
        self.assertIn("journal", assess(evidence).targets[0].blockers)

    def test_missing_duplicate_unordered_and_unrealistic_targets_are_rejected(self):
        for evidence in (samples()[:1], samples() * 2, [samples()[0], samples()[0]]):
            with self.subTest(evidence=evidence), self.assertRaises(ValueError):
                assess(evidence)
        for value in (samples()[0]["target_at"], timestamp(NOW + timedelta(seconds=1))):
            evidence = samples()
            evidence[1]["target_at"] = value
            with self.assertRaises(ValueError):
                assess(evidence)
        self.assertTrue(assess(list(reversed(samples()))).simulation_passed)

    def test_invalid_utc_values_negative_intervals_and_bool_counts_are_rejected(self):
        bad_values = {
            "target_at": ("2026-06-20T08:00:00-04:00", "2026-06-20T12:00:00", "2026-06-20"),
            "started_at": ("2026-06-20T11:00:00Z",),
            "finished_at": ("2026-06-20T11:59:59Z",),
            "recovered_through": ("2026-06-20T12:00:01Z",),
            "archive_lag_seconds": (-1, False),
            "reconciliation_expected": (-1, True),
            "debit_total_irr": (-1, True),
            "journal_verified": ("true", 1),
        }
        for key, values in bad_values.items():
            for value in values:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    evidence = samples()
                    evidence[1][key] = value
                    assess(evidence)
