"""Verify Android upgrade metadata gates without a connected device."""

from dataclasses import replace
import unittest

from android_upgrade import PACKAGE, check_pair, parse_apk


def build(code=40000, package=PACKAGE, signer="a" * 64, permissions=None):
    badging = f"package: name='{package}' versionCode='{code}' versionName='test'\n"
    certificate = f"Signer #1 certificate SHA-256 digest: {signer}\n"
    manifest = f"package: {package}\n"
    if permissions:
        manifest += permissions + "\n"
    return parse_apk(badging, certificate, manifest)


class AndroidUpgradeTests(unittest.TestCase):
    def test_increasing_standard_pair(self):
        check_pair(build(), build(40001, signer="A" * 64,
            permissions="uses-permission: name='android.permission.INTERNET'"))

    def test_wrong_signer_package_and_version_rejected(self):
        prior = build()
        update = build(40001)
        for expected, wrong in (
            ("certificates differ", replace(update, signer="b" * 64)),
            ("standard Hamrah package", replace(update, package=PACKAGE + ".sms")),
            ("strictly higher", replace(update, version=prior.version)),
            ("strictly higher", replace(update, version=prior.version - 1)),
        ):
            with self.subTest(expected=expected), self.assertRaisesRegex(ValueError, expected):
                check_pair(prior, wrong)

    def test_messaging_permissions_rejected_on_either_apk(self):
        for line in ("uses-permission: name='android.permission.RECEIVE_SMS'",
                     "uses-permission-sdk-23: name='android.permission.READ_SMS'",
                     "uses-permission: name='android.permission.RECEIVE_MMS'"):
            with self.subTest(line=line):
                with self.assertRaisesRegex(ValueError, "messaging permissions"):
                    check_pair(build(permissions=line), build(40001))
                with self.assertRaisesRegex(ValueError, "messaging permissions"):
                    check_pair(build(), build(40001, permissions=line))

    def test_missing_ambiguous_or_malformed_report_rejected(self):
        for signer in ("invalid", "a" * 64 + "\nSigner #2 certificate SHA-256 digest: " + "b" * 64):
            with self.subTest(signer=signer), self.assertRaisesRegex(ValueError, "exactly one"):
                build(signer=signer)
        with self.assertRaisesRegex(ValueError, "Malformed APK permission report"):
            build(permissions="uses-permission: invalid")
        with self.assertRaisesRegex(ValueError, "does not match"):
            parse_apk(f"package: name='{PACKAGE}' versionCode='1' ",
                      "Signer #1 certificate SHA-256 digest: " + "a" * 64, "package: other")
