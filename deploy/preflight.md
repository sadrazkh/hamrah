# A1.1 staged image rehearsal

Run `bash deploy/verify-image.sh` on an isolated Linux Docker host from a full checkout. The GitHub Actions server job runs the same command. It needs the pinned first-alpha commit in local Git history, .NET 11, Docker, curl and OpenSSL. Run `python -m unittest discover -s deploy` for the package checks.

The script uses randomly named containers and a local PostgreSQL 18 instance with disposable credentials. It verifies clean migrations twice, then builds the pinned first-alpha image and uses it to seed a different database. The new image must return readiness 503 against the old schema. Missing or bad migration configuration must fail before cutover. After applying current migrations twice, the new image must report readiness 204. Database loss must return readiness 503 while liveness and the web shell remain available.

The rehearsal mounts a writable container volume for the data protection key ring. A loopback-only synthetic antiforgery request causes key generation. The app container is replaced, and the next request must reuse the persisted key files. Neither the antiforgery reply nor the key fingerprints are printed.

The operator should preserve database and key volumes and keep the previous compatible image available. If preflight fails, leave traffic on that image, repair the release inputs and rerun before a new cutover. Actual HTTPS, secrets, permissions and reliability on Harbora are verified separately in A1.2.

The [server job for `70bb902`](https://github.com/sadrazkh/hamrah/actions/runs/50689855737/job/156414593013) passed the full isolated Docker rehearsal. This closes A1.1. The separate web job failed in that workflow run.

The [workflow for `e53e53f`](https://github.com/sadrazkh/hamrah/actions/runs/50783479038) repeated the server rehearsal successfully. The contract, web, Android, SMS and connected jobs also passed in that run.

The Android, SMS and connected CI jobs share a [pinned Robolectric SDK step](../.github/actions/robolectric-sdk/prepare.sh). It verifies the cached instrumented Android 35 jar, retries public Maven downloads on a cache miss and exposes the verified directory to Gradle. When changing the Robolectric SDK, update the artifact version, digest and cache key together.
