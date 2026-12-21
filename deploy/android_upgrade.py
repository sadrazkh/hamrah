"""Rehearse standard Android APK upgrade compatibility with a disposable key."""

import argparse
from dataclasses import dataclass
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "app.hamrah.guest"
MAX_VERSION = 2_100_000_000
ON_WINDOWS = os.name == "nt"
PACKAGE_LINE = re.compile(r"^package: name='([^']+)' versionCode='([0-9]+)'(?: |$)", re.M)
SIGNER_LINE = re.compile(r"^Signer #[0-9]+ certificate SHA-256 digest: ([0-9a-f]{64})$", re.M | re.I)
PERMISSION_LINE = re.compile(r"^uses-permission(?:-sdk-[0-9]+)?: name='([^']+)'", re.M)


@dataclass(frozen=True)
class Apk:
    package: str
    version: int
    signer: str
    permissions: frozenset[str]


def parse_apk(badging: str, certificates: str, permissions: str) -> Apk:
    packages = PACKAGE_LINE.findall(badging)
    signers = SIGNER_LINE.findall(certificates)
    names = permissions.splitlines()
    if len(packages) != 1 or len(signers) != 1 or not names:
        raise ValueError("Expected standard APK metadata and exactly one verified signer.")
    package, version = packages[0]
    if names[0] != f"package: {package}":
        raise ValueError("APK permission report does not match package metadata.")
    if not 0 < int(version) <= MAX_VERSION:
        raise ValueError("Unsupported Android version code.")
    declared = PERMISSION_LINE.findall(permissions)
    if len(declared) != sum(line.startswith("uses-permission") for line in names):
        raise ValueError("Malformed APK permission report.")
    return Apk(package, int(version), signers[0].lower(), frozenset(declared))


def check_pair(prior: Apk, update: Apk) -> None:
    if prior.package != PACKAGE or update.package != PACKAGE:
        raise ValueError("Both APKs must use the standard Hamrah package.")
    if prior.signer != update.signer:
        raise ValueError("APK signing certificates differ. Preserve the existing installation.")
    if update.version <= prior.version:
        raise ValueError("The update version code must be strictly higher.")
    if any("SMS" in name or name in {"android.permission.RECEIVE_MMS", "android.permission.RECEIVE_WAP_PUSH"}
           for apk in (prior, update) for name in apk.permissions):
        raise ValueError("The standard APKs must stay free of messaging permissions.")


def run(command, *, capture=False, **kwargs):
    if ON_WINDOWS and Path(command[0]).suffix.lower() in {".bat", ".cmd"}:
        # Windows launches batch files through cmd.exe even without shell=True.
        if any(re.search(r'[&|<>^%!"\r\n]', os.fspath(arg)) for arg in command):
            raise ValueError("Batch tool arguments contain unsupported shell characters.")
    return subprocess.run(command, check=True, encoding="utf-8", errors="replace",
                          capture_output=capture, **kwargs).stdout


def inspect_apk(build_tools: Path, path: Path) -> Apk:
    aapt = build_tools / ("aapt.exe" if ON_WINDOWS else "aapt")
    apksigner = build_tools / ("apksigner.bat" if ON_WINDOWS else "apksigner")
    if not path.is_file():
        raise ValueError("APK file does not exist.")
    verified = run([apksigner, "verify", "--print-certs", path], capture=True)
    badging = run([aapt, "dump", "badging", path], capture=True)
    permissions = run([aapt, "dump", "permissions", path], capture=True)
    return parse_apk(badging, verified, permissions)


def rehearse(args) -> None:
    android = ROOT / "android"
    gradle = args.gradle or android / ("gradlew.bat" if ON_WINDOWS else "gradlew")
    env = os.environ.copy()
    jdk = env.get("JAVA_HOME")
    keytool_name = "keytool.exe" if ON_WINDOWS else "keytool"
    keytool = Path(jdk) / "bin" / keytool_name if jdk else keytool_name
    if not 0 < args.prior_code < MAX_VERSION:
        raise ValueError("Choose a positive prior version code with room for an update.")
    with TemporaryDirectory(prefix="hamrah-upgrade-", dir=args.work_root) as folder:
        work = Path(folder)
        key = work / "rehearsal.keystore"
        script = work / "isolated.gradle"
        script.write_text(
            "allprojects { project ->\n"
            "  def root = new File(System.getenv('HAMRAH_REHEARSAL_ROOT'))\n"
            "  project.layout.buildDirectory.set(new File(root, project.name))\n"
            "}\n",
            encoding="utf-8",
        )
        sdk_home = work / "android-home"
        sdk_home.mkdir()
        env["ANDROID_USER_HOME"] = str(sdk_home)
        env["HAMRAH_REHEARSAL_ROOT"] = str(work)
        # Android's debug signing config uses this conventional disposable password.
        env["HAMRAH_REHEARSAL_KEY_PASS"] = "android"
        run([keytool, "-genkeypair", "-noprompt", "-keystore", key, "-storetype", "JKS",
             "-storepass:env", "HAMRAH_REHEARSAL_KEY_PASS", "-keypass:env", "HAMRAH_REHEARSAL_KEY_PASS",
             "-alias", "androiddebugkey", "-keyalg", "RSA", "-keysize", "2048",
             "-validity", "30", "-dname", "CN=Hamrah Disposable Upgrade Rehearsal"], capture=True, env=env)
        command = [gradle, "--no-daemon", "--project-cache-dir", work / "project-cache", "-I", script]
        if args.offline:
            command.append("--offline")
        if args.init_script:
            command.extend(["-I", args.init_script])
        built = work / "app" / "outputs" / "apk" / "debug" / "app-debug.apk"
        pair = []
        for code in (args.prior_code, args.prior_code + 1):
            run([*command, ":app:assembleDebug", "-PbankSms=false",
                 f"-PrehearsalVersionCode={code}", f"-PrehearsalDebugKeystore={key}"],
                cwd=android, env=env)
            pair.append(inspect_apk(args.build_tools, built))
            if pair[-1].version != code:
                raise ValueError("APK version does not match the rehearsal version code.")
        check_pair(*pair)
        print(f"Verified a disposable APK pair with version codes {pair[0].version} and {pair[1].version}.")


def resolved(value: str) -> Path:
    return Path(value).resolve()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-tools", type=resolved, required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("rehearse", help="Build and check a disposable metadata-only pair.")
    build.add_argument("--prior-code", type=int, default=40000)
    build.add_argument("--work-root", type=resolved)
    build.add_argument("--gradle", type=resolved)
    build.add_argument("--init-script", type=resolved)
    build.add_argument("--offline", action="store_true")
    check = commands.add_parser("check", help="Verify existing synthetic APKs before device installation.")
    check.add_argument("prior", type=resolved)
    check.add_argument("update", type=resolved)
    args = parser.parse_args()
    try:
        if args.command == "rehearse":
            rehearse(args)
        else:
            prior = inspect_apk(args.build_tools, args.prior)
            update = inspect_apk(args.build_tools, args.update)
            check_pair(prior, update)
            print(f"Verified {PACKAGE} upgrade from version code {prior.version} to {update.version}.")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        detail = str(error) if isinstance(error, ValueError) else "A required tool did not finish successfully."
        parser.exit(1, f"Upgrade preflight failed. {detail}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
