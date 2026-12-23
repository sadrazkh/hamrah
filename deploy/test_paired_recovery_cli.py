"""In-memory and temporary synthetic input checks for the R3.4 worksheet CLI."""

from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from paired_recovery_cli import blank, check, main, LIMIT
from test_paired_recovery_report import pair


def sample():
    reports = []
    for index, trace in enumerate(pair()):
        trace["scope"].update(account="owner-1", workspace="space-1")
        trace["payment"]["operation"] = "op-1"
        trace["ledger"]["effects"][0]["operation"] = "op-1"
        trace["restore"].update(fromEpoch="epoch-1", toEpoch="epoch-2")
        trace["offlineEdit"].update(operation="op-2", epoch="epoch-1")
        trace["guestBackup"] = dict.fromkeys(trace["guestBackup"], f"cursor-{index + 1}")
        reports.append(dict(revisionBefore=index + 8, revisionAfter=0, revokedAccess="denied",
                            unconfirmedImportAdvanced=False, trace=trace))
    return reports


class WorksheetTests(unittest.TestCase):
    def invoke(self, *args):
        out, err = StringIO(), StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = main(list(args))
        return code, out.getvalue(), err.getvalue()

    def test_blank_templates_never_supply_observations(self):
        for client in ("web", "android"):
            code, out, err = self.invoke("template", client)
            self.assertEqual((code, err), (0, ""))
            self.assertEqual(json.loads(out), blank(client))
        with self.assertRaises(ValueError):
            check([blank("android"), blank("web")])

    def test_rewound_new_generation_and_device_specific_cursors(self):
        self.assertEqual(check(sample()[::-1]), [])
        a, b = sample()
        b.update(revisionAfter=1, revokedAccess="allowed", unconfirmedImportAdvanced=True)
        b["trace"]["offlineEdit"]["replays"] = 1
        b["trace"]["guestBackup"]["afterCursor"] = "cursor-3"
        self.assertEqual(check([a, b]), ["guest-cursor", "guest-import", "pending-mismatch",
                                        "pending-review",
                                        "revision-mismatch", "revoked-access"])

    def test_malformed_and_unredacted_input(self):
        for section, key, value in [
            ("scope", "account", "private@example.invalid"),
            ("restore", "fromEpoch", "01010101-1010-4010-8010-101010101010"),
            ("payment", "entry", "entry-123456789"),
            ("guestBackup", "beforeCursor", "not-an-alias"),
            ("offlineEdit", "state", "free text"),
            ("ledger", "effects", [{"operation": "op-1", "entry": "private", "amountIrr": 100}]),
            ("ledger", "other", "unknown"),
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                a, b = sample()
                b["trace"][section][key] = value
                check([a, b])
        for key, value in [("revisionAfter", True), ("revisionBefore", -1), ("notes", "free text")]:
            with self.assertRaises(ValueError):
                a, b = sample()
                b[key] = value
                check([a, b])

    def test_cli_reads_bounded_local_files_and_returns_only_fixed_diagnostics(self):
        with tempfile.TemporaryDirectory() as root:
            x, y = Path(root, "left.json"), Path(root, "right.json")
            a, b = sample()
            x.write_text(json.dumps(a), encoding="utf-8-sig")
            y.write_text(json.dumps(b), encoding="utf-8")
            code, out, err = self.invoke("check", x, y)
            self.assertEqual((code, err), (0, ""))
            self.assertEqual(json.loads(out), {"findings": [], "operatorReviewRequired": True})
            b["trace"]["staleSession"] = "accepted"
            y.write_text(json.dumps(b), encoding="utf-8")
            code, out, err = self.invoke("check", x, y)
            self.assertEqual((code, err), (1, ""))
            self.assertEqual(json.loads(out)["findings"], ["stale-session"])
            for content in [
                b"\xff", b" " * LIMIT + json.dumps(b).encode(),
                json.dumps(b).replace('"epoch":', '"epoch":"epoch-1","epoch":').encode(),
                json.dumps(b).replace("owner-1", "private@example.invalid").encode(),
            ]:
                y.write_bytes(content)
                self.assertEqual(self.invoke("check", x, y), (2, "", "Invalid or unredacted worksheet pair.\n"))
            self.assertEqual(self.invoke("check", x, x)[0], 2)
            self.assertEqual(self.invoke("check", x, Path(root, "sensitive")),
                             (2, "", "Invalid or unredacted worksheet pair.\n"))
