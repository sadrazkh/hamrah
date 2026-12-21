"""Synthetic project and single-source progress invariants for P2.3."""
from copy import deepcopy
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/project_membership.json"


def replay(workspaces, attempt):
    """Apply one fixture-only step. Rejections leave the supplied state intact."""
    workspace = workspaces[attempt["workspace"]]
    match attempt["kind"]:
        case "link":
            if attempt["projectWorkspace"] != attempt["workspace"]:
                return "scope-mismatch"
            task = next(row for row in workspace["tasks"] if row["id"] == attempt["task"])
            if workspace["project"]["id"] != attempt["project"]:
                return "missing-project"
            task["project"] = attempt["project"]
        case "manual-progress":
            goal = workspace["goals"][attempt["goal"]]
            if goal["source"] != "manual":
                return "source-mismatch"
            if any(row["operation"] == attempt["operation"] for row in workspace["history"]):
                return "duplicate"
            goal["value"] += attempt["delta"]
            workspace["history"].append({key: attempt[key] for key in ("operation", "goal", "delta")})
        case "archive":
            if workspace["project"]["id"] != attempt["project"]:
                return "missing-project"
            workspace["project"]["state"] = "archived"
        case _:
            raise ValueError("Unknown fixture step")
    return "applied"


class ProjectMembershipVectors(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        self.workspaces = deepcopy(self.fixture["workspaces"])

    def test_denied_steps_preserve_both_workspaces(self):
        for attempt in self.fixture["attempts"][:-1]:
            with self.subTest(kind=attempt["kind"], expected=attempt["expect"]):
                before = deepcopy(self.workspaces)
                self.assertEqual(replay(self.workspaces, attempt), attempt["expect"])
                self.assertEqual(self.workspaces, before)

    def test_archive_preserves_tasks_progress_history_and_other_scope(self):
        attempt = self.fixture["attempts"][-1]
        expect = deepcopy(self.workspaces)
        expect["personal"]["project"]["state"] = "archived"
        self.assertEqual(replay(self.workspaces, attempt), attempt["expect"])
        self.assertEqual(self.workspaces, expect)
        personal = self.workspaces["personal"]
        self.assertEqual({row["id"]: row["state"] for row in personal["tasks"]},
                         self.fixture["expectedRetainedTasks"])
        self.assertEqual({key: row["value"] for key, row in personal["goals"].items()},
                         self.fixture["expectedProgress"])
        self.assertEqual(personal["history"], self.fixture["expectedHistory"])
