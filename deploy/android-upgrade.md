# A2.1 Android signature and upgrade rehearsal

The [rehearsal](android_upgrade.py) builds two standard debug APKs from one source checkout. It generates one new test certificate and uses it for both APKs. Each assembly is isolated from the normal Gradle output, project cache and Android debug key. The temporary directory and its key and APKs are removed at the end. Use a disposable workspace for this check.

Run from the repository root with JDK 21, the Android SDK and Build Tools 35.0.0 configured.

```sh
python deploy/android_upgrade.py --build-tools "$ANDROID_HOME/build-tools/35.0.0" rehearse
python -m unittest discover -s deploy -v
```

The default test version codes are 40000 and 40001. The Android branch CI job runs this check on non-tag builds. The [release workflow](../docs/66-prerelease.md) still takes its artifact and version code from the normal Android build. The check performs package and signature comparisons. Installation and storage migration evidence belong to A2.2.

## Check a synthetic device pair

An operator preparing a device check can verify an existing prior APK and proposed update before installation. Use synthetic data and a dedicated test emulator or device. Both APKs must have been signed with the same test key.

```sh
python deploy/android_upgrade.py --build-tools "$ANDROID_HOME/build-tools/35.0.0" check prior.apk update.apk
```

The verifier runs `apksigner verify --print-certs` and `aapt dump badging` and inspects manifest permissions. It checks for exactly one valid signer per APK, matching SHA-256 certificate digests, the standard application ID and a strictly increasing version code. Both manifests must stay free of messaging permissions. The separate [SMS package](../docs/91-bank-receiver.md) fails the standard package check.

If preflight fails, keep the installed version and preserve the [portable backup](../docs/57-portable-backup.md). Check the package, version and signing inputs before trying again. An ephemeral key generated for this rehearsal cannot sign a replacement for an existing installation with a different certificate. Retain the old installation while arranging an explicit migration or compatible update. The rehearsal has no install, uninstall, upload or publishing step.
