# D02 · Tagged test builds

Status · Implemented in [Hamrah checks](../.github/workflows/guest.yml). The owner has authorized public prereleases for Hamrah. This does not authorize deployment, production signing or delivery to individual testers. Original project work remains subject to [LICENSE](../LICENSE).

## Trigger and version contract

- Push an annotated Git tag on the reviewed main commit. Supported channels are `vMAJOR.MINOR.PATCH-alpha.N`, `-beta.N` and `-rc.N` with positive N. Example `v0.2.0-alpha.1`. Existing guest and design tags do not trigger distribution.
- Match the version without `v` in the Android versionName, web package manifest and root lockfile entries. Increase the Android versionCode for each build. Use a fresh tag for any source change. Protocol schema and design edition have separate versions.
- PRs, branch pushes and the existing manual debug build cannot execute the prerelease job. Restrict permission to push release tags to trusted maintainers. Never rerun a published tag.

## Build and verification

1. The contract check validates [package rules](../deploy/test_package.py). Web and Android retain their tested dist tree and signed debug APK for one day during a tag run. Android checks the version in the manifest and accepts only the owner's tester certificate.
2. Only after contracts, browser, Android, Docker/PostgreSQL and connected acceptance succeed, [package.py](../deploy/package.py) checks HEAD and stages the verified APK, a web ZIP with index.html at the root, a Harbora build context and a complete Git source archive. Source comes from the checked-out commit. Local credentials, test databases and signing keys have no place in these archives. The runner retains the combined artifact for 30 days.
3. Only the final isolated job can write repository contents. It does not check out or execute project code. Verify the remote tag target and all four entries of SHA256SUMS.txt before [creating the prerelease](https://cli.github.com/manual/gh_release_create) with the existing tag. Do not mark the release as latest. The five release assets are public. GitHub may also display its own source snapshots.
4. Download the five named assets into one directory and run `sha256sum --strict -c SHA256SUMS.txt`. A digest checks download integrity. It is not a production signing identity. Rehearse upgrades with synthetic records. Keep an encrypted backup before changing installations.

## Stable tester key and default server

Up to `v0.2.0-alpha.4` each tag build signed the APK with a one-time CI key. Android then refuses to update an installed version, and removing the app deletes guest data. The owner created a stable key on 2026-12-29. From `v0.2.0-alpha.5` on, a tag run stops before publication when the APK has any other signer, including the one-time key that a missing secret would cause.

- Repository secrets: `HAMRAH_TESTER_KEYSTORE_BASE64`, `HAMRAH_TESTER_STORE_PASSWORD`, `HAMRAH_TESTER_KEY_ALIAS` and optionally `HAMRAH_TESTER_KEY_PASSWORD` when it differs from the store password. Only the packaging step of a tag run reads them. Pull requests, branch runs and the test step never receive them.
- Repository variable: `HAMRAH_DEFAULT_SERVER`, an HTTPS origin such as `https://hamrah.example.org` without a path. It fills the server field on the Android sign-in form. The user can still change it. An invalid value fails the build.
- The key belongs to the owner. Keep an offline copy with its password. A lost key cannot be recreated and forces another reinstall. Never commit it. This tester key does not decide the production signing identity or application ID.
- The first package with this key still needs one reinstall because earlier alphas used other keys. Export an encrypted backup first and restore it afterwards. Later packages with a higher versionCode update in place.
- Expected signer certificate SHA-256: `3cb3cf5dd2964d8e2c51e3870e82481e0fd4b9ec142405867d1791b177f5f356`. It is public and also stands in the workflow as `TESTER_SIGNER`. Changing the key means changing this value on purpose, in a reviewed commit, and one more reinstall for every tester.
- After a failed signer check, correct the secrets and rerun the failed jobs. The tag stays where it is because nothing was published.

## First published build

[Run 50538750750](https://github.com/sadrazkh/hamrah/actions/runs/50538750750) passed on `0c32db89322b241ff23a58ed8884fd460c4c21ce`. The [public alpha](https://github.com/sadrazkh/hamrah/releases/tag/v0.2.0-alpha.1) has four packages and a checksum manifest. All four asset digests reported by GitHub matched the downloaded manifest. Real hardware and VPS acceptance are separate.

## Failure and rollback

On a failed check inspect its job. A transient failure can be retried before publication. If intermediate artifacts have expired, rerun the complete workflow before publication. For a failed upload inspect any draft before retrying. Never overwrite assets on an existing public version or move a published tag. Roll back to a known compatible build after resolving pending operations and checking backup compatibility. No server, schema or secret change is part of this workflow.
