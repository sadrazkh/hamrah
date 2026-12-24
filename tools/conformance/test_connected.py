import hashlib
import json
import unittest

from test_contracts import API, read, validator

ID = "00000000-0000-4000-8000-000000000001"
DIGEST = "a" * 64


class Connected(unittest.TestCase):
    def test_balance_review_is_final_and_explicit(self):
        part = read("tests/fixtures/cloud/guest-transfer.json")["cases"]["lostResponse"]["GuestChunk"]
        accepted = dict(part, balanceReview="synthetic-review")
        validator("GuestChunk").validate(accepted)
        self.assertFalse(validator("GuestChunk").is_valid(dict(accepted, final=False)))
        problem = dict(type="about:blank", title="Review", traceId="test", status=409,
                       code="guest.balance_review", sourceId=ID, reviewToken="synthetic-review",
                       warning=dict(code="balance.unknown", accountId=ID, policyVersion="1", observedRevision="0"))
        schema = validator("GuestBalanceReview")
        schema.validate(problem)
        for key in ("sourceId", "reviewToken", "warning"):
            self.assertFalse(schema.is_valid({k: v for k, v in problem.items() if k != key}))

    def test_guest_digests_are_shared_across_platforms(self):
        def digest(value):
            canonical = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
            return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

        data = read("tests/fixtures/cloud/guest-digests.json")
        preview = data["preview"]
        validator("GuestPreview").validate(preview)
        for command, item in zip(data["commands"], preview["items"], strict=True):
            validator("Command").validate(command)
            self.assertEqual(item["sourceId"], command["entityId"])
            self.assertEqual(item["digest"], digest({k: command[k] for k in ("type", "baseVersion", "payload")}))
        source = {k: preview[k] for k in ("sourceSpaceId", "includePrivate", "items")}
        self.assertEqual(preview["sourceDigest"], digest(source))

    def test_policy_coverage(self):
        policy = read("docs/27-access-policy.json")["rest"]
        operations = set()
        for path, methods in API["paths"].items():
            for method, op in methods.items():
                key = op["operationId"]
                self.assertNotIn(key, operations)
                operations.add(key)
                rule = policy[key]
                self.assertEqual((method.upper(), path, op["x-access-checks"]),
                                 (rule["method"], rule["path"], rule["checks"]))
                if "/guest/" in path:
                    self.assertIn("import-owner", rule["checks"])
                    self.assertEqual(method == "post", rule["cookieAntiforgery"])
        self.assertEqual(operations, set(policy))

    def test_username_registration_and_exclusive_login_identifiers(self):
        register = validator("UsernameRegistration")
        sign_in = validator("SignIn")
        data = dict(username="Owner_32", password="x" * 18)
        register.validate(data)
        for channel in ("web", "android"):
            sign_in.validate(dict(data, channel=channel))
            self.assertFalse(sign_in.is_valid(dict(data, channel=channel, email="a@example.invalid")))
            self.assertFalse(sign_in.is_valid(dict(channel=channel, password=data["password"])))
        for invalid in ("xy", "x" * 33, "user@example.invalid", "no spaces", "abc\n"):
            self.assertFalse(register.is_valid(dict(data, username=invalid)))
        for extra in ("email", "sourceSpaceId", "role"):
            self.assertFalse(register.is_valid(dict(data, **{extra: ID})))

    def test_password_change_and_recovery_code_shapes(self):
        change = validator("PasswordChange")
        data = dict(currentPassword="x" * 15, newPassword="y" * 128)
        change.validate(data)
        for wrong in (dict(currentPassword="x" * 14), dict(newPassword="y" * 129), dict(userId=ID)):
            self.assertFalse(change.is_valid(dict(data, **wrong)))
        issued = validator("RecoveryCode")
        code = "2222-3333-4444-5555-6666-7777-ABCD"
        issued.validate(dict(code=code, createdAt="2027-01-01T00:00:00Z"))
        for ambiguous in "01ILOU":
            self.assertFalse(issued.is_valid(dict(code=code[:-1] + ambiguous, createdAt="2027-01-01T00:00:00Z")))
        status = validator("RecoveryCodeStatus")
        for created in (None, "2027-01-01T00:00:00Z"):
            status.validate(dict(supported=True, createdAt=created))
        self.assertFalse(status.is_valid(dict(supported=True, createdAt=None, code=code)))
        recover = validator("PasswordRecovery")
        claim = dict(username="Owner_32", newPassword="y" * 15)
        for typed in (code, code.replace("-", "").lower(), code.replace("-", "  ")):
            recover.validate(dict(claim, code=typed))
        for extra in ("email", "password", "channel"):
            self.assertFalse(recover.is_valid(dict(claim, code=code, **{extra: "x" * 15})))
        # The code never travels in an address, and recovery works without a session.
        self.assertEqual([], API["paths"]["/v1/auth/recover"]["post"]["security"])
        for path in ("/v1/auth/password", "/v1/auth/recovery-code", "/v1/auth/recover"):
            for operation in API["paths"][path].values():
                self.assertNotIn("parameters", operation)

    def test_login_is_not_import(self):
        data = dict(email="guest@example.invalid", password="x" * 18, channel="web")
        validator("SignIn").validate(data)
        self.assertFalse(validator("SignIn").is_valid(dict(data, sourceSpaceId=ID)))
        session = dict(sessionId=ID, deviceId=ID, userId=ID, expiresAt="2027-01-01T00:00:00Z",
                       workspaceIds=[ID], channel="web")
        validator("LoginResult").validate(session)
        self.assertFalse(validator("LoginResult").is_valid(dict(session, accessToken="x" * 43)))

    def test_guest_mapping_survives_response_loss_but_requires_fresh_review_on_change(self):
        cases = read("tests/fixtures/cloud/guest-transfer.json")["cases"]
        for examples in cases.values():
            for schema, value in examples.items():
                validator(schema).validate(value)
        plan = cases["preview"]["GuestPlan"]
        approval = cases["approve"]["GuestApproval"]
        part = cases["lostResponse"]["GuestChunk"]
        status = cases["lostResponse"]["GuestStatus"]
        for record in (approval, part, status):
            self.assertEqual(record["importId"], plan["importId"])
        self.assertEqual(plan["reviewDigest"], approval["reviewDigest"])
        self.assertEqual(approval["reviewDigest"], part["reviewDigest"])
        self.assertEqual(status["mappings"], plan["items"])
        self.assertEqual(part["items"][0]["command"]["entityId"], status["mappings"][0]["targetId"])
        self.assertEqual(int(status["nextPart"]), int(part["part"]) + 1)
        changed = cases["changedTime"]
        self.assertNotEqual(changed["GuestPlan"]["reviewDigest"], approval["reviewDigest"])
        self.assertEqual(changed["GuestPlan"]["items"][0]["classification"], "changedInterpretation")
        self.assertEqual(changed["Problem"]["status"], 409)

    def test_import_needs_explicit_review(self):
        item = dict(sourceId=ID, kind="task", version="1", digest=DIGEST)
        data = dict(workspaceId=ID, epoch=ID, sourceSpaceId=ID, sourceDigest=DIGEST,
                    items=[item], includePrivate=False)
        validator("GuestPreview").validate(data)
        item["text"] = "unreviewed"
        self.assertFalse(validator("GuestPreview").is_valid(data))
        consent = dict(importId=ID, mode="merge", sourceDigest=DIGEST, reviewDigest=DIGEST,
                       decisions=[dict(sourceId=ID, targetId=ID, action="link")])
        validator("GuestApproval").validate(consent)
        del consent["reviewDigest"]
        self.assertFalse(validator("GuestApproval").is_valid(consent))
        validator("GuestStatus").validate(dict(importId=ID, state="reviewRequired", mappings=[], nextPart="0"))
        validator("Problem").validate(dict(type="about:blank", title="Review again", status=409,
                                           code="guest.review_required", traceId="synthetic"))
