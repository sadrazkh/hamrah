import unittest

from backup_policy import Base, DAY, assess


class BackupChain(unittest.TestCase):
    def setUp(self):
        self.now = 15 * DAY + 3600
        self.bases = [Base(day * DAY, day * 2, "old" if day < 2 else "new") for day in range(16)]
        self.archive = {i: "old" if i < 4 else "new" for i in range(32)}

    def problems(self, lag=0, keys=("new", "old")):
        return assess(self.now, self.bases, self.archive, keys, 31, self.now - lag)

    def test_expired_base_still_required(self):
        del self.bases[0]
        del self.archive[0], self.archive[1]
        self.assertEqual(self.problems(), set())
        del self.bases[0]
        self.assertEqual(self.problems(), {"no-anchor"})

    def test_gap_and_key(self):
        self.assertEqual(self.problems(keys=("new",)), {"missing-key"})
        del self.archive[2], self.archive[31]
        self.assertEqual(self.problems(), {"wal-gap"})
        del self.bases[5]
        self.assertEqual(self.problems(), {"wal-gap", "daily-gap"})

    def test_lag(self):
        self.assertEqual(self.problems(-1), {"invalid-clock"})
        self.assertEqual(self.problems(599), set())
        self.assertEqual(self.problems(600), {"lag-alert"})
        self.assertEqual(self.problems(899), {"lag-alert"})
        self.assertEqual(self.problems(900), {"lag-alert", "rpo-breach"})
