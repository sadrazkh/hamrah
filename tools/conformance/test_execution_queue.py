"""Execution readiness and release gates are separate."""
from graphlib import CycleError
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools.specs import execution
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

    def test_isolated_paths_and_boundaries(self):
        task = self.tasks["A1.1"]
        task.update(paths=["web/tests/sample.test.ts", "docs/sol/A1.1.md"],
                    avoid="No runtime registration", stop="Missing contract")
        validate(self.parents, self.tasks)
        for bad in ("web/src", "web/src/../App.ts", "server/src/New.cs", "web/src/*.ts",
                    "/tmp/file.ts", "web/tests/other.ts\\file.ts"):
            with self.subTest(path=bad), self.assertRaises(ValueError):
                validate(self.parents, {**self.tasks, "A1.1": dict(task, paths=[*task["paths"], bad])})
        self.tasks["A2.1"].update(paths=["web/tests/SAMPLE.test.ts", "docs/sol/A2.1.md"],
                                  avoid="No runtime registration", stop="Missing contract")
        with self.assertRaisesRegex(ValueError, "duplicate Sol path"):
            validate(self.parents, self.tasks)
        task["stop"] = ""
        with self.assertRaisesRegex(ValueError, "boundaries"):
            validate(self.parents, self.tasks)

    def test_astra_only_query_and_test_roots(self):
        task = self.tasks["A1.1"]
        task.update(model="Astra 6.3", avoid="No wiring", stop="Missing policy",
                    paths=["server/src/Hamrah.Workflows/Queries/Sample.cs",
                           "server/tests/Hamrah.Integration.Tests/SampleTests.cs",
                           "docs/astra/A1.1.md"])
        validate(self.parents, self.tasks)
        for bad in ("server/src/Hamrah.Host/Program.cs", "server/src/Hamrah.Workflows/Queries/../A.cs",
                    "server/tests/Hamrah.Integration.Tests/Sample.csproj"):
            with self.assertRaises(ValueError):
                validate(self.parents, {**self.tasks, "A1.1": dict(task, paths=task["paths"] + [bad])})
        task.update(model="Sol", paths=[task["paths"][0], "web/tests/test.test.ts", "docs/sol/A1.1.md"])
        with self.assertRaises(ValueError):
            validate(self.parents, self.tasks)


class StagedSolTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        replacement = patch.object(execution, "ROOT", self.root)
        replacement.start()
        self.addCleanup(replacement.stop)
        execution.git("init", "--quiet")
        (self.root / "existing").write_text("baseline")
        execution.git("add", "existing")
        execution.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                      "-c", "commit.gpgsign=false", "commit", "-qm", "Synthetic baseline")
        self.paths = ["web/tests/check.test.ts", "docs/sol/A1.1.md"]
        self.tasks = {"A1.1": dict(id="A1.1", model="Sol", state="ready", paths=self.paths,
                                   avoid="No runtime changes", stop="Contract missing")}

    def check(self, staged=True):
        return execution.sol_scope(self.tasks, "A1.1", staged)

    def test_astra_preflight_and_staged_additions(self):
        task = self.tasks["A1.1"]
        task.update(model="Astra 6.3", paths=["docs/astra/A1.1.md", "deploy/test_demo.py"])
        with self.assertRaises(ValueError):
            self.check(False)
        execution.worker_scope(self.tasks, "A1.1", model="Astra 6.3")
        for name in task["paths"]:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("synthetic")
            execution.git("add", "--", name)
        execution.worker_scope(self.tasks, "A1.1", True, "Astra 6.3")
        task["state"] = "external"
        with self.assertRaises(ValueError):
            execution.worker_scope(self.tasks, "A1.1", True, "Astra 6.3")

    def test_requires_exact_additions_and_no_local_edits(self):
        self.check(False)
        with self.assertRaises(ValueError):
            self.check()
        for name in self.paths:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("synthetic")
            with self.assertRaises(ValueError):
                self.check()
            execution.git("add", "--", name)
        self.check()
        with self.assertRaises(ValueError):
            self.check(False)
        (self.root / "existing").write_text("unrelated change")
        with self.assertRaises(ValueError):
            self.check()
        execution.git("add", "existing")
        with self.assertRaises(ValueError):
            self.check()

    def test_rejects_wrong_owner_state_and_existing_targets(self):
        task = self.tasks["A1.1"]
        for model, state in (("Sol", "done"), ("Sol", "external"), ("Sol", "waiting"),
                             ("Sol", "optional"), ("Astra 6.3", "ready")):
            task.update(model=model, state=state)
            with self.assertRaises(ValueError):
                self.check(False)
        task.update(model="Sol", state="ready", paths=["existing"])
        with self.assertRaisesRegex(ValueError, "already exists"):
            self.check(False)
