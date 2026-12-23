import unittest
from emulator import check


class EmulatorTests(unittest.TestCase):
    def setUp(self):
        self.rows = [f"offline_command,{n},{'fa-IR' if n % 2 else 'en'},ok,1.1" for n in range(1, 51)]

    def test_complete_commands_only(self):
        self.assertIn("A3.1 PASS", check("OK (1 test)", self.rows, 0))

    def test_partial_duplicate_bad_locale_and_invalid_duration(self):
        for rows in [self.rows[:-1], self.rows + self.rows[:1], self.rows[:1] + self.rows[:-1],
                     [self.rows[0].replace('fa-IR', 'en')] + self.rows[1:],
                     [self.rows[0].replace('1.1', '1e500')] + self.rows[1:]]:
            with self.assertRaises(ValueError):
                check("OK (1 test)", rows, 0)

    def test_crash_and_incomplete_instrumentation(self):
        with self.assertRaisesRegex(ValueError, 'crash'):
            check('Process crashed.', [], 1)
        for output, code in [('OK (0 tests)', 0), ('OK (1 test)', 124), ('FAILURES!!!', 0)]:
            with self.assertRaisesRegex(ValueError, 'failed or incomplete'):
                check(output, self.rows, code)
