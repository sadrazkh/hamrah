import unittest

from hint_simulation import Event, simulate


class SimulationTests(unittest.TestCase):
    def test_recovery_after_loss_and_duplicate(self):
        steps = [Event(1, "a", "drop"), Event(3, "b", "deliver", 1),
                 Event(4, "b", "duplicate"), Event(5, "a", "retry"),
                 Event(7, "a", "reconnect"), Event(8, "a", "pull", 1),
                 Event(10, "b", "pull", 1)]
        result = simulate(steps, head=1, budget=1)
        self.assertEqual(result, simulate(steps, head=1, budget=1))
        self.assertEqual(result.findings, ())
        self.assertEqual(result.by_instance["a"].dropped, 1)
        self.assertEqual(result.by_instance["a"].reconnects, 1)
        self.assertEqual(result.by_instance["b"].p95_ms, 2)
        self.assertEqual(result.by_instance["b"].duplicates, 1)

    def test_hints_never_advance_a_replica(self):
        result = simulate([Event(1, "a", "deliver", 0), Event(2, "b", "pull", 1)], head=1, budget=0)
        self.assertEqual(result.findings, ("client_divergence",))
        self.assertEqual(result.by_instance["a"].divergent, 1)

    def test_revocation_and_exhaustion_are_sticky(self):
        steps = [Event(1, "a", "revoke"), Event(2, "a", "duplicate"),
                 Event(3, "a", "pull", 1), Event(4, "b", "retry"),
                 Event(5, "b", "retry"), Event(6, "b", "reconnect"), Event(7, "b", "pull", 1)]
        result = simulate(steps, head=1, budget=1)
        self.assertEqual(set(result.findings), {"client_divergence", "revoked_delivery", "retry_exhausted"})
        self.assertEqual(result.by_instance["b"].reconnects, 0)
        self.assertEqual(result.by_instance["a"].divergent, 1)

    def test_only_contiguous_pulls_apply(self):
        steps = [Event(0, "a", "pull", 1), Event(0, "a", "pull", 2), Event(1, "b", "pull", 2)]
        result = simulate(steps, head=2, budget=1)
        self.assertEqual(result.by_instance["a"].converged, 1)
        self.assertEqual(result.by_instance["b"].divergent, 1)
        self.assertIn("unordered_pull", result.findings)

    def test_invalid_scripts(self):
        for steps in ([Event(1, "a", "drop"), Event(0, "a", "drop")],
                      [Event(0, "b", "deliver", 1)], [Event(0, "unknown", "retry")],
                      [Event(0, "a", "pull", True)]):
            with self.assertRaises(ValueError):
                simulate(steps, head=1, budget=1)
