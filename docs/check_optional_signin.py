"""I1.1 design-only provider verdicts. No provider, network or credentials."""
import json
from pathlib import Path
import unittest

from jsonschema import Draft202012Validator, FormatChecker


def load(name):
    return json.loads(Path(__file__).with_name(name).read_text(encoding="utf-8"))


PLAN = load("103-optional-signin.json")
API = load("20-openapi.json")
ACCESS = load("27-access-policy.json")
SCHEMAS = API["components"]["schemas"] | PLAN["schemas"]
OPS = PLAN["operations"]


def validator(name):
    return Draft202012Validator({"components": {"schemas": SCHEMAS},
                                 "$ref": "#/components/schemas/" + name},
                                format_checker=FormatChecker())


def verdict(*, purpose="login", channel="web", enabled=True, used=False, elapsed=0,
            origin="https://example.invalid", rp="example.invalid", verified=True,
            present=True, channelMatch=True, purposeMatch=True, owner="owner",
            active=True, recent=True, providerOwner="owner", sameEmail=False,
            nonce=True, alternatives=1):
    """Inputs represent trusted ceremony outcomes, never client-supplied flags."""
    policy = PLAN["policy"]
    if not enabled:
        return "feature.disabled"
    if (used or elapsed >= policy["ttlSeconds"] or not channelMatch or not purposeMatch
            or not active or owner != "owner" or not verified):
        return "proof.invalid"
    if purpose in ("register", "linkGoogle", "remove") and not recent:
        return "proof.invalid"
    if purpose == "remove":
        return "empty" if alternatives else "method.required"
    if purpose in ("register", "login"):
        if not present or origin != policy["origin"] or rp != policy["rp"]:
            return "proof.invalid"
        return "empty" if purpose == "register" else channel
    if not nonce:
        return "proof.invalid"
    # sameEmail is deliberately ignored.
    if purpose == "linkGoogle":
        return "empty" if providerOwner is None else "method.unavailable"
    if purpose == "loginGoogle" and providerOwner == "owner":
        return channel
    return "proof.invalid"


class OptionalSignIn(unittest.TestCase):
    def test_isolated_extension(self):
        self.assertEqual(PLAN["enabled"], dict.fromkeys(["passkey", "google", "emailEnrollment", "sms"], False))
        self.assertEqual(PLAN["policy"]["userVerification"], "required")
        self.assertEqual(ACCESS["identity"], "ASP.NET Core Identity")
        sign_in = ACCESS["rest"]["signIn"]
        self.assertEqual(sign_in["checks"], API["paths"][sign_in["path"]]["post"]["x-access-checks"])
        validator("SignIn").validate(dict(username="Sample_1", password="x" * 20, channel="web"))
        self.assertFalse(PLAN["schemas"].keys() & API["components"]["schemas"].keys())
        for name, op in OPS.items():
            self.assertNotIn(op["path"], API["paths"])
            self.assertTrue(op["cookieAntiforgery"])
            self.assertTrue({"rate-limit", "web-antiforgery", "provider-enabled", "channel-binding"} <= set(op["checks"]))
            if name == "finish":
                self.assertIn("claim-once", op["checks"])
            if name == "remove":
                self.assertIn("remaining-method", op["checks"])
            for schema in [op["request"], *op["responses"].values()]:
                if schema:
                    Draft202012Validator.check_schema(SCHEMAS[schema])

    def test_request_and_response_shapes(self):
        begin = PLAN["examples"]["begin"]
        validator(OPS["begin"]["responses"]["200"]).validate(begin)
        for channel in ("web", "android"):
            for name, payload in (
                ("begin", dict(purpose="login")),
                ("finish", dict(ceremonyId=begin["ceremonyId"], response={"synthetic": True})),
                ("remove", dict(methodId=begin["ceremonyId"], recentProof="synthetic")),
            ):
                check = validator(OPS[name]["request"])
                check.validate(dict(payload, channel=channel))
                self.assertFalse(check.is_valid(dict(payload, channel=channel, userId="other")))
        web = PLAN["examples"]["web"]
        self.assertFalse(validator("LoginResult").is_valid(dict(web, accessToken="x" * 43)))

    def test_synthetic_principals(self):
        for case in PLAN["cases"]:
            with self.subTest(case=case["name"]):
                facts = case["facts"]
                outcome = verdict(**facts)
                self.assertEqual(outcome, case["expect"])
                op = OPS["remove" if facts.get("purpose") == "remove" else "finish"]
                if outcome == "empty":
                    self.assertIsNone(op["responses"]["204"])
                    continue
                example = PLAN["examples"][outcome]
                status = str(example.get("status", 200))
                validator(op["responses"][status]).validate(example)
                if status == "200":
                    self.assertEqual(example["channel"], outcome)
                    self.assertEqual(example["userId"], PLAN["examples"]["web"]["userId"])
                else:
                    self.assertEqual(example["code"], outcome)
                    self.assertEqual(set(example), {"type", "title", "traceId", "code", "status"})


if __name__ == "__main__":
    unittest.main()
