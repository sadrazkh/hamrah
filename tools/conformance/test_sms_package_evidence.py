"""Check offline SMS package isolation using only synthetic observations."""
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/sms_package_evidence.json"
STANDARD = "app.hamrah.guest"
RECEIVE = "android.permission.RECEIVE_SMS"
MESSAGING = {"android.permission.RECEIVE_MMS", "android.permission.RECEIVE_WAP_PUSH"}


def review(report):
    if not isinstance(report, dict) or set(report) != {"ordinary", "experimental"}:
        return "invalid"
    ordinary, experimental = report["ordinary"], report["experimental"]
    fields = {"package", "build", "permissions", "installer", "grant", "denial", "revocation"}
    for record in (ordinary, experimental):
        if not isinstance(record, dict) or set(record) != fields:
            return "invalid"
        permissions = record["permissions"]
        if not isinstance(permissions, list) or not all(isinstance(p, str) and p for p in permissions):
            return "invalid"
        if len(set(permissions)) != len(permissions):
            return "invalid"
    if (ordinary["package"], ordinary["build"]) not in ((STANDARD, "debug"), (STANDARD, "release")):
        return "invalid"
    if (experimental["package"], experimental["build"]) != (STANDARD + ".sms", "debug"):
        return "invalid"

    def messaging(row):
        return {p for p in row["permissions"] if "SMS" in p or p in MESSAGING}

    if messaging(ordinary) or messaging(experimental) != {RECEIVE}:
        return "invalid"
    if tuple(ordinary[key] for key in ("installer", "grant", "denial", "revocation")) != (
        "installed", "not-requested", "not-applicable", "not-applicable"
    ):
        return "invalid"
    outcome = tuple(experimental[key] for key in ("installer", "grant", "denial", "revocation"))
    return {
        ("installed", "granted", "collection-blocked", "collection-blocked"): "isolated",
        ("blocked", "not-tested", "installer-blocked", "not-tested"): "installer-blocked",
        ("installed", "denied", "collection-blocked", "not-tested"): "grant-blocked",
        ("installed", "not-tested", "not-tested", "not-tested"): "untested",
    }.get(outcome, "invalid")


class SmsPackageEvidenceTests(unittest.TestCase):
    def cases(self):
        return json.loads(FIXTURE.read_bytes())

    def test_synthetic_outcomes_are_distinct(self):
        for case in self.cases():
            with self.subTest(case=case["name"]):
                self.assertEqual(case["expected"], review(case["observation"]))

    def test_rejects_swapped_ids_and_extra_permissions(self):
        sample = self.cases()[0]["observation"]
        ordinary, experimental = sample["ordinary"], sample["experimental"]
        self.assertEqual("invalid", review(dict(ordinary=experimental, experimental=ordinary)))
        self.assertEqual("invalid", review(dict(sample, ordinary=dict(ordinary, permissions=[RECEIVE]))))
        self.assertEqual("invalid", review(dict(sample, experimental=dict(
            experimental, permissions=[RECEIVE, "android.permission.READ_SMS"]))))

    def test_refuses_missing_denial_and_private_fields(self):
        sample = self.cases()[0]["observation"]
        experimental = sample["experimental"]
        self.assertEqual("invalid", review(dict(sample, experimental=dict(experimental, denial="not-tested"))))
        for name in ("sender", "message", "signer"):
            self.assertEqual("invalid", review(dict(sample, experimental=dict(experimental, **{name: "synthetic"}))))
        del experimental["denial"]
        self.assertEqual("invalid", review(sample))
