# R1.2 · Local closure and cancellation acceptance

Use synthetic users only. The [server evidence protocol](70-suspension.md) and [loss policy gates](closure.md) still govern activation. This client exercise does not enable a production provider or purge worker.

## Entry and fencing

- Web requires a development build, Web Locks and HTTPS on the literal IPv4 loopback host. Android requires a debuggable build and the same HTTPS host. A capability check gates creation. A missing or false flag cannot authorize suspension.
- Generate 32 random bytes on the client and show their unpadded URL-safe encoding. Ask the tester to save and re-enter the code, supply the password and explicitly confirm. Keep proof and password out of analytics, persisted state, backup, traces and queue records. Do not retain screenshots. A match proves re-entry only.
- Serialize against connected work and recheck identity. Clear local connected credentials or grants before the single request. A 202 leaves the client signed out. A transport failure can mean the server committed. Keep the saved code and check state separately. Never submit automatically on resume, timeout, token refresh or reconnect. Do not erase guest records.
- Signed-out cancellation stays available in the isolated test environment when creation is disabled. A 204 does not mint credentials. Sign in again and re-pair Telegram separately. Do not restore previous sessions or delivery consent.

## Verification and rollback

Use the [repository commands](../AGENTS.md). Web tests include [the exchange](../web/tests/closure-exchange.test.ts) and [a mocked loopback browser flow](../web/e2e/closure.spec.ts). Android [tests](../android/app/src/test/kotlin/hamrah/ClosureExperimentTest.kt) cover rejection, stale identity, loss of a reply and guest isolation. No physical device or live account is covered. Disable creation first. Preserve cancellation and evidence for the entire pending window. Real use requires a reviewed loss policy, independent storage and restore exercises.
