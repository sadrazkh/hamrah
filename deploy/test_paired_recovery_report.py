"""Synthetic-only tests for paired recovery evidence."""
from copy import deepcopy
import unittest

from paired_recovery_report import validate


def sample_trace():
    return {
        "client": "web",
        "scope": {"account": "demo-owner", "workspace": "demo-space"},
        "payment": {"operation": "payment-1", "entry": "entry-1", "amountIrr": 2_500_000,
                    "initialResponse": "lost", "receipt": "accepted"},
        "restore": {"fromEpoch": "before", "toEpoch": "after", "snapshotComplete": True},
        "offlineEdit": {"operation": "edit-1", "epoch": "before", "receipt": "missing",
                        "state": "pending", "reviewRequired": True, "replays": 0},
        "staleSession": "rejected",
        "guestBackup": {"beforeCursor": "after-5", "afterCursor": "after-5"},
        "ledger": {"openingIrr": 7_000_000, "finalIrr": 4_500_000,
                   "effects": [{"operation": "payment-1", "entry": "entry-1", "amountIrr": 2_500_000}]},
    }


def pair():
    web = sample_trace()
    android = deepcopy(web)
    android["client"] = "android"
    # Cursor tokens belong to each client. Compare only before and after within one trace.
    android["guestBackup"] = {"beforeCursor": "android-5", "afterCursor": "android-5"}
    return [web, android]


class PairedRecoveryReportTests(unittest.TestCase):
    def test_complete_pair_agrees_and_output_is_redacted(self):
        observations = pair()
        self.assertEqual(validate(observations), ())
        self.assertEqual(validate(list(reversed(observations))), ())
        self.assertEqual(observations, pair())

    def test_abnormal_recovery_fails_both_clients(self):
        def duplicate(trace):
            trace["ledger"]["effects"].append(deepcopy(trace["ledger"]["effects"][0]))

        cases = [
            ("payment-effects", duplicate),
            ("pending-review", lambda t: t["offlineEdit"].update(reviewRequired=False)),
            ("pending-review", lambda t: t["offlineEdit"].update(replays=1)),
            ("stale-session", lambda t: t.update(staleSession="accepted")),
            ("guest-cursor", lambda t: t["guestBackup"].update(afterCursor="advanced")),
            ("ledger", lambda t: t["ledger"].update(finalIrr=7_000_000)),
            ("restore", lambda t: t["restore"].update(snapshotComplete=False)),
            ("payment", lambda t: t["payment"].update(initialResponse="accepted")),
        ]
        for client in (0, 1):
            for expected, mutate in cases:
                with self.subTest(client=client, expected=expected):
                    observations = pair()
                    mutate(observations[client])
                    self.assertIn(expected, validate(observations))

    def test_incomplete_or_unpaired_observations(self):
        for observations in (None, [{}], [sample_trace()], [sample_trace(), sample_trace()]):
            with self.subTest(observations=type(observations)):
                self.assertEqual(validate(observations), ("pair-incomplete",))
        observations = pair()
        del observations[1]["payment"]["receipt"]
        self.assertEqual(validate(observations), ("evidence-incomplete",))
        observations = pair()
        observations[1]["unexpected"] = "sensitive value"
        self.assertEqual(validate(observations), ("evidence-incomplete",))

    def test_cross_client_agreement_checks_scope_identity_epochs_and_totals(self):
        changes = [
            ("scope-mismatch", "scope", {"workspace": "different"}),
            ("payment-mismatch", "payment", {"operation": "different"}),
            ("restore-mismatch", "restore", {"toEpoch": "different"}),
            ("pending-mismatch", "offlineEdit", {"operation": "different"}),
            ("ledger-mismatch", "ledger", {"openingIrr": 8_000_000, "finalIrr": 5_500_000}),
        ]
        for expected, field, update in changes:
            with self.subTest(field=field):
                observations = pair()
                observations[1][field].update(update)
                self.assertIn(expected, validate(observations))

    def test_types_do_not_substitute_for_explicit_values(self):
        observations = pair()
        observations[0]["offlineEdit"]["replays"] = False
        observations[1]["ledger"]["finalIrr"] = 4_500_000.0
        self.assertEqual(validate(observations), ("evidence-incomplete",))
