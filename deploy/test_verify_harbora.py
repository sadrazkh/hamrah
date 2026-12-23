"""Exercise release inputs without a deployment, network, Docker or application credentials."""
from fnmatch import fnmatchcase
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from verify_harbora import check_context, git, reference, verify


class HarboraTests(unittest.TestCase):
    def test_release_selection_contains_all_docker_copy_inputs(self):
        # The Docker build runs on a checkout. Ensure a reduced release ZIP can supply those same inputs.
        tree = git("ls-tree", "-r", "--name-only", "HEAD").decode().splitlines()
        with ZipFile(BytesIO(reference("HEAD"))) as bundle:
            files = set(bundle.namelist())
            self.assertTrue({"harbora.yml", ".dockerignore", "Dockerfile", "LICENSE"} <= files)
            dockerfile = bundle.read("Dockerfile").decode()
            self.assertIn('CMD ["dotnet", "Hamrah.Host.dll"]', dockerfile)
            self.assertIn("EXPOSE 8080", dockerfile)
            for line in dockerfile.splitlines():
                if not line.startswith("COPY ") or line.startswith("COPY --from="):
                    continue
                for source in line.split()[1:-1]:
                    paths = {p for p in tree if (p.startswith(source) if source.endswith("/")
                             else fnmatchcase(p, source))}
                    self.assertTrue(paths, source)
                    self.assertFalse(paths - files, source)
            version = json.loads(bundle.read("web/package.json"))["version"]
            check_context(bundle, bundle, version)

    def test_manifest_required_before_reading_members(self):
        with tempfile.TemporaryDirectory() as work:
            path = Path(work) / "hamrah-harbora-v1.0.0-alpha.1.zip"
            path.write_bytes(b"synthetic")
            path.with_name("SHA256SUMS.txt").write_text("0" * 64 + "  " + path.name)
            with self.assertRaisesRegex(ValueError, "SHA256SUMS"):
                verify("v1.0.0-alpha.1", path)

    def test_archive_must_match_the_selected_commit_and_all_inputs(self):
        def bundle(comment=b"original", name="Dockerfile", body=b"one"):
            data = BytesIO()
            with ZipFile(data, "w") as archive:
                archive.comment = comment
                archive.writestr(name, body)
            return ZipFile(data)
        with bundle() as expected:
            for case, message in [({"comment": b"other"}, "commit"), ({"name": "README"}, "member"),
                                  ({"body": b"two"}, "differs")]:
                with self.subTest(case=case), bundle(**case) as archive:
                    with self.assertRaisesRegex(ValueError, message):
                        check_context(archive, expected, "1.0.0-alpha.1")

    def test_locked_restore_requires_sibling_lock(self):
        data = BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr("web/package.json", '{"version":"1"}')
            archive.writestr("web/package-lock.json", '{"version":"1","packages":{"":{"version":"1"}}}')
            archive.writestr("server/src/Hamrah.Host/Hamrah.Host.csproj", "synthetic")
        with ZipFile(data) as bundle:
            with self.assertRaisesRegex(ValueError, "dependency lock"):
                check_context(bundle, bundle, "1")
