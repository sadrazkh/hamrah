# A1.1 staged image rehearsal

Run `bash deploy/verify-image.sh` on an isolated Linux Docker host from a full checkout. The GitHub Actions server job runs the same command. It needs the pinned first-alpha commit in local Git history, .NET 11, Docker, curl and OpenSSL. Run `python -m unittest discover -s deploy` for the package checks.

The script uses randomly named containers and a local PostgreSQL 18 instance with disposable credentials. It verifies clean migrations twice, applies the [grants file](../server/src/Hamrah.Host/runtime-grants.sql) from the image twice and serves the web and key ring checks through that restricted role. It then builds the pinned first-alpha image and uses it to seed a different database. The new image must return readiness 503 against the old schema. Missing or bad migration configuration must fail before cutover. After applying current migrations twice, the new image must report readiness 204. Database loss must return readiness 503 while liveness and the web shell remain available.

The rehearsal mounts a writable container volume for the data protection key ring. A loopback-only synthetic antiforgery request causes key generation. The app container is replaced, and the next request must reuse the persisted key files. Neither the antiforgery reply nor the key fingerprints are printed.

The operator should preserve database and key volumes and keep the previous compatible image available. If preflight fails, leave traffic on that image, repair the release inputs and rerun before a new cutover. Actual HTTPS, secrets, database permissions on the target and reliability on Harbora are verified separately in A1.2.

The [server job for `70bb902`](https://github.com/sadrazkh/hamrah/actions/runs/50689855737/job/156414593013) passed the full isolated Docker rehearsal. This closes A1.1. The separate web job failed in that workflow run.

The [workflow for `e53e53f`](https://github.com/sadrazkh/hamrah/actions/runs/50783479038) repeated the server rehearsal successfully. The contract, web, Android, SMS and connected jobs also passed in that run.

The Android, SMS and connected CI jobs share a [pinned Robolectric SDK step](../.github/actions/robolectric-sdk/prepare.sh). It verifies the cached instrumented Android 35 jar, retries public Maven downloads on a cache miss and exposes the verified directory to Gradle. When changing the Robolectric SDK, update the artifact version, digest and cache key together.

## Offline release ZIP check

From a trusted Git checkout with the local release tag, run the following command using Python 3.11 or later. Keep the downloaded Harbora ZIP and its matching `SHA256SUMS.txt` in the same directory. The script lives in this checkout, outside the reduced deployment archive.

```sh
python deploy/verify_harbora.py v0.2.0-alpha.2 /path/to/hamrah-harbora-v0.2.0-alpha.2.zip
```

The check compares the asset digest to its manifest, then compares the archive commit, complete member list and uncompressed file contents to the local tag using the [release selection](package.py) and Linux line endings. It checks the web and lockfile versions against the tag and requires a dependency lock for every included server project. It reads no deployment settings and extracts no files. The local tag must be trusted independently. A matching downloaded manifest alone cannot establish provenance.

For [alpha 2](https://github.com/sadrazkh/hamrah/releases/tag/v0.2.0-alpha.2), the public ZIP passed with 316 files and nine locked .NET projects at commit `51ec06222c3e775f7c0b483d69bbc43ba1c79ded`. Expected SHA-256 is `e550e5aa54627811ad76433098c7676e89ddcd109c6abd6e2e0a5af0d8e5cddf`. The [tag workflow](https://github.com/sadrazkh/hamrah/actions/runs/51311428511) built the image from the checkout. The offline check compares source inputs. It does not execute the image, validate a Harbora installation, or close A1.2.

The [deployment tests](test_verify_harbora.py) exercise the release selection against the repository's current single-line Dockerfile COPY instructions, including every tracked child of a copied directory. They skip image-to-image copies. Review these tests when changing COPY syntax, the release allowlist or ignore rules. For historical tags with a different allowlist, use a verifier matching that packaging revision. A mismatch should stop the handoff until the operator verifies the archive, tag and packaging revision. Keep the prior compatible deployment in place.
