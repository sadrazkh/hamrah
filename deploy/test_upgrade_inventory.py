from dataclasses import replace
import unittest

from upgrade_inventory import Snapshot, compare


class UpgradeInventoryTests(unittest.TestCase):
    def setUp(self):
        self.old = Snapshot("hamrah", "test-signer", 40000, {"tasks": 2},
                            {"reminders": True}, ("pending-a", "pending-b"))
        self.new = replace(self.old, version=40001)

    def test_matching_inventory(self):
        self.assertEqual("matched", compare(self.old, self.new))
        self.assertEqual("matched", compare(self.old, replace(self.new, pending=("pending-b", "pending-a"))))

    def test_changed_operation_with_equal_count(self):
        self.assertEqual("inventory-changed", compare(self.old, replace(self.new, pending=("pending-a", "pending-c"))))

    def test_counts_and_flags(self):
        self.assertEqual("inventory-changed", compare(self.old, replace(self.new, counts={"tasks": 1})))
        self.assertEqual("inventory-changed", compare(self.old, replace(self.new, flags={"reminders": False})))

    def test_incompatible_pairs(self):
        for candidate in (replace(self.new, signer="other-signer"), replace(self.new, package="hamrah.sms")):
            self.assertEqual("separate-target-backup-check", compare(self.old, candidate))

    def test_invalid_or_nonincreasing_pair(self):
        for candidate in (self.old, replace(self.new, signer=""), replace(self.new, pending=("a", "a"))):
            self.assertEqual("invalid", compare(self.old, candidate))
