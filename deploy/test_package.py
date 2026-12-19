"""Offline gates for the public tag workflow."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import package


class PackageTests(unittest.TestCase):
    def test_release_channel_and_versions(self):
        version = json.loads((package.ROOT / "web/package.json").read_text())["version"]
        package.check_tag("v" + version)
        for tag in ("design-v0.11", "guest-v0.1.0", "v1.0.0", "v1.0.0-alpha.0",
                    "v1.2.3-beta.1/extra", "v2.0.0-rc.001", "v1.0.0-rc.1;echo"):
            self.assertIsNone(package.TAG.fullmatch(tag))
        with self.assertRaises(ValueError):
            package.check_tag("v" + version + "9")

    def test_archive_boundaries(self):
        for name in ("../item", "/tmp/file", "file.key", "local.properties", "web/.env.local",
                     "debug.keystore", "staging.PFX", "server/src/bin/data", "folder/file.sqlite"):
            self.assertFalse(package.safe_path(name), name)
        self.assertTrue(package.safe_path("server/src/Modules/Finance/Account.cs"))
        with tempfile.TemporaryDirectory() as work:
            path = Path(work) / "bundle.zip"
            with ZipFile(path, "w") as archive:
                archive.writestr("index.html", "test")
                archive.writestr("web/.env", "fake")
            with self.assertRaisesRegex(ValueError, "Missing"):
                package.verify(path, ["sw.js"])
            with self.assertRaisesRegex(ValueError, "Unexpected path"):
                package.verify(path, ["index.html"], True)

    def test_tag_target_mismatch_stops_before_writing(self):
        with patch.object(package, "check_tag"), patch.object(package.subprocess, "check_output", return_value="abcd"):
            with self.assertRaisesRegex(ValueError, "Checkout"):
                package.package("v1.0.0-rc.1", "ef01", None, None, None)
