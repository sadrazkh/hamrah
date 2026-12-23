"""Exercise the offline staging CLI without staging access."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from staging_cli import main
from staging_report import ACTIONS, CHANNELS, EXPECTED


REVISION = "a" * 40


def fixture():
    return dict(
        EXPECTED,
        commit=REVISION,
        readiness=204,
        channels={channel: dict.fromkeys(ACTIONS, True) for channel in CHANNELS},
    )


class StagingCliTest(unittest.TestCase):
    def invoke(self, args):
        stdout, stderr = StringIO(), StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            result = main(args)
        return result, stdout.getvalue(), stderr.getvalue()

    def check(self, source, revision=REVISION):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "report.json"
            path.write_bytes(source.encode("utf-8"))
            return self.invoke(["check", str(path), revision])

    def test_template_uses_known_fields_and_leaves_all_observations_empty(self):
        code, stdout, stderr = self.invoke(["template"])
        self.assertEqual((code, stderr), (0, ""))
        report = json.loads(stdout)
        self.assertEqual(report.keys(), fixture().keys())
        self.assertTrue(all(value is None for key, value in report.items() if key != "channels"))
        self.assertEqual(report["channels"], {channel: dict.fromkeys(ACTIONS) for channel in CHANNELS})
        self.assertEqual(self.check(stdout), (1, "", "Invalid staging report.\n"))

    def test_matching_revision_is_required(self):
        report = json.dumps(fixture())
        self.assertEqual(self.check(report), (0, "Staging report checks passed.\n", ""))
        self.assertEqual(self.check(report, "b" * 40), (1, "", "Staging revision mismatch.\n"))
        for revision in ("A" * 40, "a" * 39, "not-a-commit"):
            with self.subTest(revision=revision):
                self.assertEqual(self.check(report, revision), (2, "", "Invalid expected revision.\n"))

    def test_invalid_documents_share_safe_diagnostic(self):
        complete = json.dumps(fixture())
        for name, source in (
            ("empty", ""), ("malformed", '{"hidden":"sample secret"'),
            ("duplicate", '{"commit":"sample secret",' + complete[1:]),
            ("extra", complete[:-1] + ',"hidden":"sample secret"}'),
            ("oversized", complete + " " * 4096),
        ):
            with self.subTest(name=name):
                self.assertEqual(self.check(source), (1, "", "Invalid staging report.\n"))

    def test_missing_input_path_is_not_echoed(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "sensitive-filename.json"
            self.assertEqual(self.invoke(["check", str(path), REVISION]), (1, "", "Invalid staging report.\n"))
