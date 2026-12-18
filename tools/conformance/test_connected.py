import unittest

from test_contracts import API, read, validator

ID = "00000000-0000-4000-8000-000000000001"
DIGEST = "a" * 64


class Connected(unittest.TestCase):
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

    def test_login_is_not_import(self):
        data = dict(email="guest@example.invalid", password="x" * 18, channel="web")
        validator("SignIn").validate(data)
        self.assertFalse(validator("SignIn").is_valid(dict(data, sourceSpaceId=ID)))
        session = dict(sessionId=ID, deviceId=ID, userId=ID, expiresAt="2027-01-01T00:00:00Z",
                       workspaceIds=[ID], channel="web")
        validator("LoginResult").validate(session)
        self.assertFalse(validator("LoginResult").is_valid(dict(session, accessToken="x" * 43)))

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
