"""Synthetic parser checks. No timers, accounts, browser or device access."""

import csv
from io import StringIO
import unittest

from worksheet import template, validate


def sample(gate="F1.4", client="android"):
    sheet = StringIO()
    template(gate, client, sheet)
    rows = list(csv.reader(StringIO(sheet.getvalue())))
    for row in rows[1:]:
        expected = row[5]
        result = "generic" if expected == "best_effort" else expected
        row[6] = "" if result == "manual" else "2026-12-31T23:59:58Z"
        row[7] = "2027-01-01T00:00:01Z" if result in ("generic", "foreground") else ""
        row[8:11] = [result, "no", "no"]
        if gate == "F1.4":
            confirmation = row[4] in ("cold", "manual_review")
            row[11:] = ["2", "2", "yes" if confirmation else "no", "3" if confirmation else "2"]
    return rows


def report(rows):
    stream = StringIO()
    csv.writer(stream).writerows(rows)
    stream.seek(0)
    return validate(*rows[1][:2], stream)


class WorksheetTests(unittest.TestCase):
    def test_round_trip_all_matrices_and_locale_coverage(self):
        for gate in ("D1.3", "F1.4"):
            for client in ("android", "pwa"):
                result = report(sample(gate, client))
                self.assertEqual(0, result["flagged_rows"])
                self.assertEqual([], result["missing_payment_checks"])
                self.assertTrue(result["hardware_review_required"])
                self.assertEqual({"fa-IR", "en"}, {row["locale"] for row in result["observations"]})
                self.assertIn(3, [row.get("delay_seconds") for row in result["observations"]])

    def test_reject_omitted_duplicate_changed_scope_and_freeform_columns(self):
        rows = sample()
        for bad in (rows[:-1], rows + rows[1:2]):
            with self.assertRaises(ValueError):
                report(bad)
        for column, value in ((1, "pwa"), (3, "other"), (6, "2026-12-31"), (9, "notes"), (12, "-1")):
            invalid = sample()
            invalid[2][column] = value
            with self.assertRaises(ValueError):
                report(invalid)
        rows[1].append("unexpected")
        with self.assertRaises(ValueError):
            report(rows)

    def test_no_payment_from_open_or_repeat_and_no_duplicate_alert(self):
        rows = sample()
        rows[1][12] = "3"
        rows[2][-1] = "3"
        rows[4][10] = "yes"
        result = report(rows)
        self.assertEqual(3, result["flagged_rows"])
        self.assertEqual([["write_before_confirmation"], ["ledger_delta"], [], ["duplicate"]],
                         [r["issues"] for r in result["observations"][:4]])

    def test_missing_confirmation_and_forbidden_confirmation(self):
        rows = sample()
        for row in rows[1:]:
            if row[4] == "cold":
                row[-2:] = ["no", "2"]
            if row[4] == "paid":
                row[-2:] = ["yes", "3"]
        result = report(rows)
        self.assertEqual(["connected"], result["missing_payment_checks"])
        self.assertEqual(4, result["flagged_rows"])

    def test_task_privacy_and_stale_delivery(self):
        rows = sample("D1.3", "pwa")
        closed = next(r for r in rows if r[4] == "closed")
        closed[7:10] = ["2027-01-01T00:00:00Z", "generic", "yes"]
        result = report(rows)
        self.assertEqual(1, result["flagged_rows"])
        self.assertEqual(["private_content", "delivery"],
                         next(o["issues"] for o in result["observations"] if o["scenario"] == "closed"))

    def test_catch_up_edges_and_early_signal(self):
        for gate, client, seconds, expected in (
                ("D1.3", "android", 1800, []), ("D1.3", "android", 1801, ["outside_window"]),
                ("D1.3", "pwa", 900, ["outside_window"]), ("F1.4", "pwa", 900, ["outside_window"]),
                ("F1.4", "android", 899, []), ("F1.4", "android", -1, ["early"])):
            rows = sample(gate, client)
            baseline = next(row for row in rows if row[4] in ("baseline", "cold"))
            baseline[6] = "2027-01-01T00:00:00Z"
            baseline[7] = (f"2027-01-01T00:{seconds // 60:02}:{seconds % 60:02}Z"
                           if seconds >= 0 else "2026-12-31T23:59:59Z")
            item = next(o for o in report(rows)["observations"] if o["scenario"] == baseline[4])
            self.assertEqual(expected, item["issues"])

    def test_crash_skipped_and_missed_are_distinct(self):
        rows = sample("F1.4", "pwa")
        for i, status in enumerate(("crash", "not_run"), 1):
            rows[i][6:] = ["", "", status] + [""] * 6
        closed = next(r for r in rows if r[4] == "closed")
        closed[7:9] = ["", "missed"]
        result = report(rows)
        self.assertEqual(3, result["flagged_rows"])
        self.assertTrue({"crash", "not_run", "missed"} <= {r["result"] for r in result["observations"]})
        closed[7] = "2027-01-01T00:00:02Z"
        with self.assertRaises(ValueError):
            report(rows)


if __name__ == "__main__":
    unittest.main()
