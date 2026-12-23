import unittest

from sms_manifest_pair import inspect_pair


NS = 'xmlns:android="http://schemas.android.com/apk/res/android"'
RECEIVER = '''<receiver android:name="hamrah.bank.DebitReceiver"
android:exported="true" android:permission="android.permission.BROADCAST_SMS">
<intent-filter><action android:name="android.provider.Telephony.SMS_RECEIVED"/></intent-filter>
</receiver>'''
SMS = '<uses-permission android:name="android.permission.RECEIVE_SMS"/>'


def manifest(suffix="", permission="", receiver=""):
    return f'<manifest {NS} package="app.hamrah.guest{suffix}">{permission}<application>{receiver}</application></manifest>'


class SmsManifestPairTest(unittest.TestCase):
    def test_valid_pair_keeps_device_status_unknown(self):
        self.assertEqual(inspect_pair(manifest(), manifest(".sms", SMS, RECEIVER)), {
            "findings": [], "installation": "unknown", "grant": "unknown",
        })

    def test_rejects_swapped_packages_and_regular_receiver(self):
        result = inspect_pair(manifest(".sms", SMS, RECEIVER), manifest())
        self.assertIn("ordinary-package", result["findings"])
        self.assertIn("ordinary-receiver", result["findings"])
        self.assertIn("ordinary-permissions", result["findings"])
        self.assertIn("experimental-package", result["findings"])

    def test_receiver_protection_and_action_are_required(self):
        for before, after in (("BROADCAST_SMS", "OTHER"), ('"true"', '"false"'),
                              ("SMS_RECEIVED", "SMS_DELIVER")):
            with self.subTest(before=before):
                result = inspect_pair(manifest(), manifest(".sms", SMS, RECEIVER.replace(before, after)))
                self.assertIn("experimental-receiver", result["findings"])

    def test_leaked_read_permission_and_extra_receiver(self):
        extra = '<uses-permission-sdk-23 android:name="android.permission.READ_SMS"/>'
        result = inspect_pair(manifest(permission=extra, receiver='<receiver android:name=".Unknown"/>'),
                              manifest(".sms", SMS + extra, RECEIVER))
        for code in ("ordinary-permissions", "experimental-permissions", "ordinary-receiver"):
            self.assertIn(code, result["findings"])

    def test_invalid_document_has_constant_error(self):
        for content in ('<secret>', '<!DOCTYPE manifest><manifest/>', 'x' * 300_000):
            with self.subTest(length=len(content)), self.assertRaisesRegex(ValueError, "^Invalid manifest$"):
                inspect_pair(content, manifest(".sms", SMS, RECEIVER))
