"""Check the downloadable Harbora build context against a trusted local Hamrah tag."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
from zipfile import BadZipFile, ZipFile

from package import HARBORA, ROOT, TAG, require, safe_path


def git(*args):
    # The release workflow uses Linux line endings. Ignore local Windows checkout settings.
    return subprocess.check_output(
        ["git", "-c", "core.autocrlf=false", "-c", "core.eol=lf", *args], cwd=ROOT
    )


def reference(commit):
    return git("archive", "--format=zip", commit, "--", *HARBORA)


def check_context(archive, expected, version):
    """Compare uncompressed inputs, independent of Git ZIP compression level and timestamps."""
    require(archive.comment == expected.comment, "Archive commit differs from the selected commit")
    require(len(set(archive.namelist())) == len(archive.infolist()), "Duplicate member")
    require(set(archive.namelist()) == set(expected.namelist()), "Unexpected or missing context member")
    files = set()
    for entry in archive.infolist():
        name = entry.filename
        mode = stat.S_IFMT(entry.external_attr >> 16)
        require(safe_path(name) and mode in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG),
                "Unsafe archive member")
        if entry.is_dir():
            require(entry.file_size == 0, "Invalid archive directory")
            continue
        files.add(name)
        require(entry.file_size == expected.getinfo(name).file_size and
                archive.read(entry) == expected.read(name), "File differs from the tagged tree")

    web = json.loads(archive.read("web/package.json"))
    lock = json.loads(archive.read("web/package-lock.json"))
    require(web["version"] == lock["version"] == lock["packages"][""]["version"] == version,
            "Unexpected web version")
    projects = [PurePosixPath(path) for path in files if path.endswith(".csproj")]
    require("server/src/Hamrah.Host/Hamrah.Host.csproj" in files, "Missing server host")
    for project in projects:
        require(str(project.with_name("packages.lock.json")) in files, "Missing .NET dependency lock")
    return len(files), len(projects)


def verify(tag, path):
    require(TAG.fullmatch(tag), "Expected a Hamrah prerelease tag")
    require(path.name == f"hamrah-harbora-{tag}.zip", "Expected the named Harbora release asset")
    manifest = path.with_name("SHA256SUMS.txt").read_text(encoding="ascii").splitlines()
    hashes = [digest for digest, _, name in (line.partition("  ") for line in manifest) if name == path.name]
    with path.open("rb") as stream:
        require(hashes == [hashlib.file_digest(stream, "sha256").hexdigest()], "Check SHA256SUMS.txt")
        stream.seek(0)
        commit = git("rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}").decode().strip()
        with ZipFile(stream) as archive, ZipFile(BytesIO(reference(commit))) as expected:
            count, projects = check_context(archive, expected, tag[1:])
    return f"Verified {count} files and {projects} locked server projects at {commit}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    try:
        print(verify(args.tag, args.archive))
    except (ValueError, KeyError, OSError, BadZipFile, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Harbora preflight failed: {error}\n")
