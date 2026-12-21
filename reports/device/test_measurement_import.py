import io
import unittest

from measurement import FIELDS, validate
from measurement_import import merge_measurements


def samples():
    commands = [
        f"offline_command,{attempt},{'fa-IR' if attempt % 2 else 'en'},ok,24"
        for attempt in range(1, 51)
    ]
    launches = [f"cold_launch,{attempt},,ok,300" for attempt in range(1, 21)]
    return commands, launches


class MeasurementImportTests(unittest.TestCase):
    def test_merges_and_validates_distinct_phases_in_template_order(self):
        commands, launches = samples()
        launches[0] = "cold_launch,1,,crash,"
        commands[1] = "offline_command,2,en,failed,"
        sheet = merge_measurements(iter(reversed(commands)), iter(reversed(launches)))
        self.assertEqual(sheet.splitlines()[0], ",".join(FIELDS))
        self.assertEqual(sheet.splitlines()[1], launches[0])
        self.assertEqual(sheet.splitlines()[21], commands[0])
        self.assertEqual(len(sheet.splitlines()), 71)
        cold, en, fa = validate(io.StringIO(sheet))
        self.assertEqual((19, 1, 300), (cold["ok"], cold["crash"], cold["median_ms"]))
        self.assertEqual((24, 1, 24), (en["ok"], en["failed"], en["p95_ms"]))
        self.assertEqual(25, fa["ok"])

    def test_rejects_missing_attempt_fifty_and_missing_launch(self):
        commands, launches = samples()
        with self.assertRaisesRegex(ValueError, "Missing 1 trials"):
            merge_measurements(commands[:-1], launches)
        with self.assertRaisesRegex(ValueError, "Missing 1 trials"):
            merge_measurements(commands, launches[1:])

    def test_rejects_duplicate_attempt_one_and_wrong_locale(self):
        commands, launches = samples()
        with self.assertRaisesRegex(ValueError, "repeated trial"):
            merge_measurements([commands[0], *commands], launches)
        commands[0] = "offline_command,1,en,ok,24"
        with self.assertRaisesRegex(ValueError, "Invalid or repeated trial"):
            merge_measurements(commands, launches)

    def test_rejects_log_text_wrong_phase_seed_and_nonempty_crash_duration(self):
        commands, launches = samples()
        for invalid in (
            "I/HamrahA3: offline_command,1,fa-IR,ok,24",
            "instrumentation output",
            "seed,1,,ok,24",
            "cold_launch,1,,ok,24",
            "offline_command,1,fa-IR,crash,0",
            "offline_command,1,fa-IR,ok,24,extra",
            "offline_command,1,fa-IR,ok",
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                merge_measurements([invalid, *commands[1:]], launches)
        with self.assertRaises(ValueError):
            merge_measurements(commands, [commands[0], *launches[1:]])

    def test_does_not_echo_arbitrary_input_in_errors(self):
        commands, launches = samples()
        arbitrary = "synthetic arbitrary text"
        with self.assertRaises(ValueError) as err:
            merge_measurements([f"offline_command,1,fa-IR,ok,{arbitrary}", *commands[1:]], launches)
        self.assertNotIn(arbitrary, str(err.exception))
