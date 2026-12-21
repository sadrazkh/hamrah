import json
import unittest

from staging_report import validate


def sample():
    return {
        "commit": "0123456789abcdef0123456789abcdef01234567",
        "readiness": 204,
        "root_pwa": True,
        "trusted_proxy": True,
        "api_cached": False,
        "api_failure_html": False,
        "guest_upload": False,
        "external_integrations": False,
        "channels": {
            name: dict(login=True, refresh=True, edit=True, logout=True)
            for name in ("android", "web")
        },
    }


class StagingReportTests(unittest.TestCase):
    def test_complete_run(self):
        self.assertTrue(validate(json.dumps(sample())))

    def test_rejects_bad_observations(self):
        for key in ("root_pwa", "trusted_proxy", "api_cached", "api_failure_html",
                    "guest_upload", "external_integrations"):
            with self.subTest(key=key):
                report = sample()
                report[key] = not report[key]
                self.assertFalse(validate(json.dumps(report)))

    def test_requires_both_channels_and_each_action(self):
        report = sample()
        del report["channels"]["android"]
        self.assertFalse(validate(json.dumps(report)))
        report = sample()
        report["channels"]["android"]["edit"] = 1
        self.assertFalse(validate(json.dumps(report)))

    def test_rejects_unexpected_fields_and_duplicate_keys(self):
        self.assertFalse(validate(json.dumps(dict(sample(), unknown="synthetic"))))
        report = json.dumps(sample())
        self.assertFalse(validate(report[:-1] + ', "readiness": 204}'))
        self.assertFalse(validate("{malformed"))

    def test_requires_revision_and_exact_http_status(self):
        self.assertFalse(validate(json.dumps(dict(sample(), readiness=204.0))))
        self.assertFalse(validate(json.dumps(dict(sample(), commit="HEAD"))))
        self.assertFalse(validate(json.dumps(dict(sample(), readiness=503))))
