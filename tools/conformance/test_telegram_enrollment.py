"""T1.1 synthetic proof outcomes, no live credentials or transport."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
TRACES = json.loads((ROOT / "tests/fixtures/cloud/telegram-enrollment.json").read_text(encoding="utf-8"))


class Enrollment:
    def __init__(self):
        self.links = {201: "paired", 301: "blocked"}
        self.roots = {"existing": "workspace-a", "paired": "workspace-b", "blocked": "workspace-c"}
        self.independent = set(self.roots)
        self.offers = set()
        self.consents = {201}

    def transition(self, subject, action, proof=None, *, private=True, fresh=True):
        owner = self.links.get(subject)
        if not private or not fresh or owner == "blocked" or proof == "blocked":
            return "denied"
        if action == "start":
            if owner:
                return "linked" if owner in self.independent else "sole"
            self.offers.add(subject)
            return "offered"
        if action in ("decline", "expire") and subject in self.offers:
            self.offers.remove(subject)
            return "unbound"
        if action == "accept" and subject in self.offers and not owner:
            self.offers.remove(subject)
            # Aliases stand in for generated Identity GUIDs.
            key = "new" if "new" not in self.roots else f"new-{len(self.roots)}"
            self.roots[key] = f"workspace-{key}"
            self.links[subject] = key
            return "sole"
        if action == "pair" and proof in self.roots:
            if owner or proof in self.links.values():
                return "occupied"
            if subject in self.offers:
                self.offers.remove(subject)
                self.links[subject] = proof
                return "linked"
        if owner and action == "discover" and proof in self.roots and proof != owner:
            return "separate"
        if owner and action == "add" and proof == owner:
            self.independent.add(owner)
            return "linked"
        if owner and action in ("lost", "unlink"):
            if owner not in self.independent:
                return "recovery-required"
            if proof == owner:
                del self.links[subject]
                self.consents.discard(subject)
                self.offers.discard(subject)
                return "detached"
        if owner and action == "send" and subject in self.consents:
            return "authorized"
        return "denied"


class TelegramEnrollmentTests(unittest.TestCase):
    def test_owner_transitions(self):
        required = {"new-and-returning", "discover-after-onboarding", "paired", "suspended", "expired-offer"}
        self.assertEqual(required, {trace["case"] for trace in TRACES})
        for trace in TRACES:
            subject = trace["subject"]
            model = Enrollment()
            for action, expected, owner, *proof in trace["steps"]:
                with self.subTest(case=trace["case"], action=action, expected=expected):
                    before = dict(model.roots)
                    self.assertEqual(expected, model.transition(subject, action, *proof))
                    self.assertEqual(owner, model.links.get(subject))
                    if action == "accept" and expected == "sole":
                        before["new"] = "workspace-new"
                    self.assertEqual(before, model.roots)
                    self.assertEqual(len(model.links), len(set(model.links.values())))
                    if expected == "detached" or owner in {"existing", "new"}:
                        self.assertEqual("denied", model.transition(subject, "send"))

    def test_offer_binds_private_subject_and_requires_fresh_proof(self):
        model = Enrollment()
        self.assertEqual("offered", model.transition(101, "start"))
        self.assertEqual("denied", model.transition(102, "accept"))
        for invalid in [{"fresh": False}, {"private": False}]:
            self.assertEqual("denied", model.transition(101, "accept", **invalid))
            self.assertEqual("denied", model.transition(201, "send", **invalid))
        self.assertNotIn("new", model.roots)
        self.assertEqual("authorized", model.transition(201, "send"))
        self.assertEqual("denied", model.transition(101, "pair", "blocked"))

    def test_equal_display_and_username_cannot_choose_an_owner(self):
        model = Enrollment()
        traces = [t for t in TRACES if t["case"] in {"new-and-returning", "suspended"}]
        self.assertEqual(1, len({(t["display"], t["username"]) for t in traces}))
        for t in traces:
            self.assertEqual(t["steps"][0][1], model.transition(t["subject"], "start"))
        self.assertEqual("sole", model.transition(101, "accept"))
        self.assertNotEqual(model.links[301], model.links[101])
        self.assertEqual("offered", model.transition(102, "start"))
        self.assertEqual("sole", model.transition(102, "accept"))
        self.assertNotEqual(model.roots[model.links[102]], model.roots[model.links[101]])
