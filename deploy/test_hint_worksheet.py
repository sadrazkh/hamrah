"""Synthetic observations only. No deployed host is contacted."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import hint_worksheet as hints


def event(phase, kind, delay=None, revoked=False):
    return {"phase": phase, "kind": kind, "delay_ms": delay, "revoked": revoked}


def trace():
    data = hints.worksheet()
    data.update(duration_seconds=90, committed_changes=21, retry_limit_per_client=3)
    for row in data["instances"]:
        row.update(authorized_clients=1, revoked_clients=0, peak_cpu_percent=45, peak_rss_mib=170,
                   peak_db_connections=6, max_retries_per_client=2,
                   finals=[{"client": 1, "expected": [1, 32], "observed": [1, 32]}])
    first, second = data["instances"]
    first["events"] = [event("fanout", "delivered", i) for i in range(1, 21)]
    first["events"].append(event("disconnect", "dropped"))
    second["revoked_clients"] = 1
    second["events"] = [event("fanout", "delivered", 100), event("rolling_restart", "reconnect"),
                        event("revocation", "dropped", revoked=True)]
    return data


class HintWorksheetTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run([sys.executable, hints.__file__, *args], text=True, capture_output=True)

    def test_template_is_incomplete_and_real_cli_uses_aggregate_results(self):
        template = self.run_cli("--template")
        self.assertEqual(template.returncode, 0)
        self.assertEqual(json.loads(template.stdout), hints.worksheet())
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "input.json"
            path.write_text(template.stdout)
            self.assertEqual(self.run_cli("--report", path).returncode, 2)
            source = trace()
            path.write_text(json.dumps(source), encoding="utf-8-sig")
            passed = self.run_cli("--report", path)
            self.assertEqual(passed.returncode, 0)
            rows = json.loads(passed.stdout)["by_instance"]
            self.assertEqual(rows["instance-1"]["p95_ms"], 19)
            self.assertEqual(rows["instance-2"]["p95_ms"], 100)
            self.assertNotIn("observed", passed.stdout)
            source["instances"][0]["finals"][0]["observed"] = None
            path.write_text(json.dumps(source))
            failed = self.run_cli("--report", path)
            self.assertEqual(failed.returncode, 1)
            self.assertEqual(json.loads(failed.stdout)["findings"], ["missing_final"])

    def test_independent_failures_and_absent_phase(self):
        data = trace()
        first, second = data["instances"]
        first["max_retries_per_client"] = 4
        first["finals"][0]["observed"] = [2, 32]
        second["events"] = [event("revocation", "duplicate", revoked=True)]
        findings = hints.report(json.dumps(data))["findings"]
        self.assertEqual(set(findings), {"revoked_delivery", "client_divergence", "retry_limit_exceeded",
                                         "no_latency", "incomplete_rolling_restart", "incomplete_revocation"})

    def test_inconsistent_counts_wrong_types_and_stale_observations(self):
        for changes in ({"authorized_clients": 2}, {"peak_cpu_percent": True},
                        {"peak_rss_mib": -1}, {"events": [event("fanout", "delivered", True)]},
                        {"events": [event("disconnect", "dropped", 3)]},
                        {"events": [event("revocation", "delivered", 1, True)]},
                        {"events": [event("fanout", "unknown")]}, {"finals": []}):
            data = trace()
            data["instances"][0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                hints.report(json.dumps(data))
        data = trace()
        row = data["instances"][0]
        row.update(authorized_clients=2, finals=row["finals"] + copy.deepcopy(row["finals"]))
        with self.assertRaises(ValueError):
            hints.report(json.dumps(data))

    def test_invalid_input_does_not_echo_fields(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "input.json"
            for source in ('{"private":"do-not-print"}', '{"x":1,"x":"do-not-print"}',
                           'do-not-print', '{"x":"' + "a" * hints.MAX_BYTES + '"}'):
                path.write_text(source)
                result = self.run_cli("--report", path)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertNotIn("do-not-print", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
