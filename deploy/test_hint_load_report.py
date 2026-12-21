"""Verify hint summaries with in-memory synthetic observations."""
import unittest

from hint_load_report import ClientFinal, HintSample, Revision, summarize


class HintLoadReportTests(unittest.TestCase):
    def test_p95_uses_distinct_delivered_samples_only(self):
        samples = [HintSample("instance-a", "delivered", number) for number in range(1, 21)]
        samples += [HintSample("instance-a", "duplicate"), HintSample("instance-a", "dropped")]
        samples += [HintSample("instance-b", "delivered", 1200)]
        report = summarize(samples, ())
        first = report.by_instance["instance-a"]
        self.assertEqual((first.delivered, first.dropped, first.duplicates, first.p95_ms), (20, 1, 1, 19))
        self.assertEqual(report.by_instance["instance-b"].p95_ms, 1200)

    def test_missed_hint_and_rolling_restart_can_converge(self):
        expected = Revision("epoch-a", 18)
        samples = [
            HintSample("before-restart", "dropped"),
            HintSample("after-restart", "reconnect"),
            HintSample("after-restart", "delivered", 3),
            HintSample("after-restart", "duplicate"),
        ]
        finals = [
            ClientFinal("before-restart", "client-a", expected, expected),
            ClientFinal("after-restart", "client-b", expected, expected),
        ]
        report = summarize(samples, finals)
        before = report.by_instance["before-restart"]
        after = report.by_instance["after-restart"]
        self.assertEqual((before.dropped, before.converged, before.p95_ms), (1, 1, None))
        self.assertEqual((after.reconnects, after.duplicates, after.converged, after.p95_ms), (1, 1, 1, 3))
        self.assertEqual(report.findings, ())

    def test_revoked_delivery_and_divergence_flagged_even_with_low_latency(self):
        expected = Revision("epoch-a", 18)
        samples = [HintSample("instance-a", "delivered", 1, revoked=True),
                   HintSample("instance-a", "duplicate", revoked=True),
                   HintSample("instance-a", "dropped", revoked=True)]
        finals = [
            ClientFinal("instance-a", "client-behind", expected, Revision("epoch-a", 17)),
            ClientFinal("instance-a", "client-wrong-epoch", expected, Revision("epoch-b", 18)),
            ClientFinal("instance-b", "client-unknown", expected, None),
        ]
        report = summarize(samples, finals)
        first = report.by_instance["instance-a"]
        self.assertEqual((first.p95_ms, first.revoked_deliveries, first.divergent), (1, 2, 2))
        self.assertEqual(report.by_instance["instance-b"].missing, 1)
        self.assertEqual(report.findings, ("client_divergence", "revoked_delivery"))

    def test_empty_samples_and_invalid_observations(self):
        report = summarize((), ())
        self.assertEqual(report.by_instance, {})
        self.assertEqual(report.findings, ())
        for invalid in [HintSample("a", "delivered"), HintSample("a", "delivered", -1),
                        HintSample("a", "delivered", float("inf")), HintSample("a", "dropped", 2),
                        HintSample("a", "invalid")]:
            with self.subTest(sample=invalid), self.assertRaises(ValueError):
                summarize([invalid], ())
        final = ClientFinal("a", "client", Revision("epoch-a", 1), None)
        with self.assertRaises(ValueError):
            summarize((), [final, final])
