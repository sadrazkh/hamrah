"""Execution readiness and release gates are separate."""
from graphlib import CycleError
import unittest

from tools.specs.execution import validate


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.parents = {"A1": {"requires": [], "points": 1},
                        "A2": {"requires": ["A1"], "points": 1}}
        self.tasks = {
            k: dict(model="Sol", gate="", needs=[], refs=["AGENTS.md"], paths=["docs"],
                    title="Fixture", baseline="Existing", verify="Run test", rollback="Undo",
                    accept=["Allow", "Reject"])
            for k in ("A1.1", "A2.1", "A2.2")
        }

    def test_synthetic_work_can_precede_parent_acceptance(self):
        self.tasks["A1.1"]["gate"] = "Requires tester"
        self.tasks["A2.1"]["activation"] = "Keep disabled pending operator acceptance"
        self.tasks["A2.2"]["needs"] = ["A1", "A2.1"]
        validate(self.parents, self.tasks)
        self.assertEqual([t["state"] for t in self.tasks.values()], ["external", "ready", "waiting"])
        self.tasks["A2.1"]["evidence"] = "Fixture passed"
        self.tasks["A1.1"].update(gate="", evidence="Tester report")
        validate(self.parents, self.tasks)
        self.assertEqual(self.tasks["A2.2"]["state"], "ready")

    def test_cannot_complete_before_gate(self):
        self.tasks["A1.1"].update(gate="Await device", evidence="Build passed")
        with self.assertRaises(ValueError):
            validate(self.parents, self.tasks)

    def test_cycle_through_parent_and_unknown_id(self):
        for dependency, error in (("A2", CycleError), ("X9.1", ValueError)):
            with self.subTest(dependency=dependency), self.assertRaises(error):
                self.tasks["A1.1"]["needs"] = [dependency]
                validate(self.parents, self.tasks)
