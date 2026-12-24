"""Stage only the tested inputs and the exact Git tree for a Hamrah prerelease."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
HARBORA = (
    ".dockerignore", "Dockerfile", "LICENSE", "harbora.yml", "deploy/README.md", "deploy/speech/README.md",
    "server/global.json", "server/Directory.Build.props", "server/Directory.Packages.props",
    "server/src", "web/index.html", "web/package.json", "web/package-lock.json",
    "web/tsconfig.json", "web/scripts", "web/public", "web/src",
    "docs/42-connected.md", "docs/43-finance.md", "docs/44-planning.md", "docs/46-assistant.md",
    "docs/47-reads.md", "docs/48-guest-import.md", "docs/50-web-connected.md", "docs/51-android-connected.md", "docs/53-live.md",
    "docs/56-ledger-clients.md", "docs/57-portable-backup.md", "docs/58-android-schedule.md",
    "docs/89-structured.md", "docs/90-online-voice.md", "docs/91-bank-receiver.md", "docs/92-telegram.md",
    "docs/83-model.md", "docs/86-cloud-dues.md", "docs/87-web-cloud-dues.md", "docs/88-android-cloud-dues.md",
    "docs/59-web-schedule.md", "docs/64-browser-protection.md", "docs/65-android-protection.md",
)
TAG = re.compile(r"v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-(alpha|beta|rc)\.[1-9]\d*", re.ASCII)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check_tag(tag):
    require(TAG.fullmatch(tag), "Expected vMAJOR.MINOR.PATCH-alpha.N, -beta.N or -rc.N")
    version = tag[1:]
    package = json.loads((ROOT / "web/package.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "web/package-lock.json").read_text(encoding="utf-8"))
    require(package["version"] == lock["version"] == lock["packages"][""]["version"] == version,
            "Web version must match the prerelease tag")
    gradle = (ROOT / "android/app/build.gradle").read_text(encoding="utf-8")
    require(re.search(r"(?m)^\s*versionName\s+'" + re.escape(version) + r"'\s*$", gradle),
            "Android version must match the prerelease tag")


def safe_path(name):
    path = PurePosixPath(name)
    return (not path.is_absolute() and "\\" not in name and ":" not in name
            and not set(path.parts).intersection({".git", "..", "node_modules", ".gradle", "bin", "obj"})
            and not any(part.lower().startswith(".env") for part in path.parts)
            and path.name.lower() != "local.properties"
            and path.suffix.lower() not in {".pem", ".key", ".pfx", ".jks", ".keystore", ".db",
                                            ".sqlite", ".sqlite3", ".log", ".apk", ".aab"})


def verify(path, expected, source=False):
    with ZipFile(path) as archive:
        files = set(archive.namelist())
        require(set(expected) <= files, f"Missing in {path.name}: {set(expected) - files}")
        if source:
            for name in files:
                require(safe_path(name), f"Unexpected path {name}")
        require(archive.testzip() is None, f"Corrupt archive {path.name}")


def package(tag, commit, apk, dist, output):
    check_tag(tag)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    require(head == commit, "Checkout differs from requested commit")
    output.mkdir(parents=True, exist_ok=False)
    android = output / f"hamrah-android-{tag}-debug.apk"
    shutil.copyfile(apk, android)
    verify(android, ["AndroidManifest.xml", "classes.dex"])
    web = output / f"hamrah-web-{tag}.zip"
    with ZipFile(web, "x", ZIP_DEFLATED) as archive:
        for path in sorted(dist.rglob("*")):
            require(not path.is_symlink(), "Unexpected web symlink")
            if path.is_file():
                archive.write(path, path.relative_to(dist))
    verify(web, ["index.html", "sw.js", "app.webmanifest", "THIRD-PARTY-NOTICES.txt"], True)
    require(b"hamrah-shell" in (dist / "sw.js").read_bytes(), "Missing service worker")
    for kind, selection in (("harbora", HARBORA), ("source", ())):
        target = output / f"hamrah-{kind}-{tag}.zip"
        subprocess.run(["git", "archive", "--format=zip", "-o", str(target.resolve()), head,
                        "--", *selection], cwd=ROOT, check=True)
        required = ["harbora.yml", "Dockerfile", "LICENSE", "web/package-lock.json",
                    "server/src/Hamrah.Host/Hamrah.Host.csproj", "web/scripts/offline.mjs"]
        if kind == "source":
            required.extend(["AGENTS.md", "android/gradlew", "docs/AGENTS.md", "deploy/package.py"])
        verify(target, required, True)
    lines = [f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in sorted(output.iterdir())]
    require(len(lines) == 4, "Expected four deliverables")
    (output / "SHA256SUMS.txt").write_bytes("".join(lines).encode("ascii"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--commit")
    parser.add_argument("--apk", type=Path, default=Path("inputs/android/app-debug.apk"))
    parser.add_argument("--web", type=Path, default=Path("inputs/web"))
    parser.add_argument("--output", type=Path, default=Path("delivery"))
    args = parser.parse_args()
    if args.check:
        check_tag(args.tag)
    else:
        package(args.tag, args.commit, args.apk, args.web, args.output)
