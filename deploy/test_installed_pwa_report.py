from copy import deepcopy
import unittest

from installed_pwa_report import valid_matrix


def sample():
    return [
        dict(language=language, standalone=True, os_class="android", browser_class="chromium",
             worker_before="old", worker_after="new", offline_capture="saved",
             pending_before=2, pending_after_restart=2, reconnect="applied",
             assistive_technology="passed", folder_revoked="blocked",
             notifications_denied="in-app", restart="reopened",
             storage_failure="reported")
        for language in ("fa-IR", "en")
    ]


class InstalledPwaReportTests(unittest.TestCase):
    def test_complete_bilingual_observations(self):
        self.assertTrue(valid_matrix(sample()))

    def test_missing_or_duplicate_language(self):
        self.assertFalse(valid_matrix(sample()[:1]))
        self.assertFalse(valid_matrix([sample()[0], sample()[0]]))

    def test_missing_and_unexpected_observations(self):
        row, other = sample()
        for key in row:
            with self.subTest(key=key):
                damaged = deepcopy(row)
                del damaged[key]
                self.assertFalse(valid_matrix([damaged, other]))
        self.assertFalse(valid_matrix([dict(row, arbitrary="synthetic"), other]))

    def test_failed_upgrade_or_device_observations(self):
        for key, value in {
            "standalone": False, "worker_after": "old", "offline_capture": "failed",
            "pending_after_restart": 1, "reconnect": "queued", "assistive_technology": "failed",
            "folder_revoked": "wrote", "notifications_denied": "system",
            "restart": "lost", "storage_failure": "reported-success",
        }.items():
            with self.subTest(key=key):
                row, other = sample()
                row[key] = value
                self.assertFalse(valid_matrix([row, other]))

    def test_requires_an_observable_pending_edit_and_explicit_classes(self):
        row, other = sample()
        self.assertFalse(valid_matrix([dict(row, pending_before=True, pending_after_restart=True), other]))
        self.assertFalse(valid_matrix([dict(row, pending_before=0, pending_after_restart=0), other]))
        self.assertFalse(valid_matrix([dict(row, os_class=" "), other]))
