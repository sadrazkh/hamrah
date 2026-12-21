# A09 and W09 · Connected acceptance

**Status** · Passed locally on synthetic accounts with the Release host modules, ASP.NET Core MVC, real HTTPS requests and PostgreSQL 18. The [connected CI job](../.github/workflows/guest.yml) repeats the sequence on Linux. [Run 50475449895](https://github.com/sadrazkh/hamrah/actions/runs/50475449895) passed contracts, server image, web, Android and connected checks on `8001094` before the task-state extension. The public tester artifact was disabled. See [web](50-web-connected.md), [Android](51-android-connected.md), [account UI](52-account-ui.md) and [transfer contract](48-guest-import.md).

## Scope and evidence

| Scenario | Required observation |
|---|---|
| [Browser registration](../web/live/connected.mjs) | Start in Persian at 360 CSS pixels. Save a purchase and a task without API traffic. Register a username without requesting a code, log in with the cookie and CSRF flow. No guest calls on sign-in. |
| [Android registration](../android/app/src/test/kotlin/hamrah/LiveConnectionTest.kt) | Save the pair through Room. Register a separate username without mail. Log in using the native transport and receive an empty replica. |
| Connected planning | Start a separate browser run with `--planning` and a fresh host so registration, sync and login rate limits remain in force. Create a weekly task with two slots, extend through the following week and submit a Persian mixed command. Approve only the task and check the remaining draft and zero posted expenses. Create one wallet and category, then confirm a second message as a pair and verify exactly one additional expense and task while the first unresolved expense stays open. Schedule two rent dates across a leap February, settle the first and cancel the remaining open date. The Android read-back run verifies two weekly slots, an override on only one occurrence preserved across extension to a third week and partial approval of an English command. |
| Monthly budget | Save and remove a browser-local category cap after submitting a reviewed expense. |
| Both uploads | Cancel a preview, request another, review and approve. A wallet without an opening balance requires explicit approval. Drop the successful final response after the server commits. Reopen, resume from status and verify receipts. Exactly two chunk attempts, one challenge and one accepted write. Keep both local rows after logout. |
| Offline payment | In the browser create a wallet, go offline, approve a Bus expense for local storage, reconnect and refresh. No expense is posted until the user chooses send. Require exactly one push and one matching entry. Open the report, change the wallet negative policy to block, then reopen the settings to read the stored value. |
| Offline task | With the Android account enable browser offline access, disconnect the browser, queue a reopen and verify zero pushes until network returns. On Android after merge change the wallet policy, explicitly queue a task completion, reconstruct the client and execute background delivery against the same server. Verify one confirmed state and an empty queue. The test invokes the delivery path directly. |
| Lost task replies | On Android complete one cloud occurrence and deliberately discard the server response. Restart the client, verify the saved pending marker and refresh by receipt. On web drop the reply to the reopen command and require receipt recovery. Assert one push per action and the correct final state on both clients. |
| Same owner on both clients | Open a fresh web profile with the Android account. Observe one completed task and expense. Reopen the occurrence on the web. Merge a second pair and repeat recovery. Sign in again on Android. Observe two open tasks and two expenses of 2,500,000 IRR each. These are distinct purchases. |

## Schedule and ledger extension

In the first browser run, move an occurrence, trash and restore its parent, open a cash wallet and post an expense against the imported category. In the final Android run, move a single occurrence, trash and restore it, then create a 2,000,000 IRR opening. Record a 25,000 IRR expense, correct it to 35,000 IRR and reverse it. Assert balances of 1,975,000, 1,965,000 and finally 2,000,000 IRR. This checks the actual ledger projection, including the absence of duplicate effective purchases after reversal. These paths ran against the local fixture. See [the ledger client contract](56-ledger-clients.md), [Android schedule](58-android-schedule.md) and [browser schedule](59-web-schedule.md).

This exercises AC-145 and AC-146 and the handoff portion of AC-147. It does not simulate a restored server, a production reverse proxy, real mail delivery, an installed PWA or hardware process death. The browser blocks service workers here. The separate offline tests use the service worker. Android runs the production client and Room under Robolectric with an in-memory credential store. It does not exercise Compose input, system biometrics or Android Keystore.

## Reproduction

Run from the root of a clean checkout. Use Java 21, Android SDK 35, Node 22, Playwright Chromium, the SDK selected by `server/global.json` and a disposable Linux Docker host.

```sh
(cd web && npm ci && npm run build && npx playwright install --with-deps chromium)
bash deploy/verify-connected.sh
```

The [runner](../deploy/verify-connected.sh) allocates its own PostgreSQL container and stops it on exit. Each [test host](../server/tests/Hamrah.ClientFixture/Program.cs) migrates a loopback database named `hamrah_test`, serves `web/dist` and the real controllers, generates a temporary certificate and accepts mail only for this run's synthetic registration addresses. Never use a shared database. The test executable is excluded from publication.

For manual runs, build the web bundle first and set `HAMRAH_TEST_DATABASE` to a disposable database on `127.0.0.1`. In `server` run `dotnet restore --locked-mode`, `dotnet build tests/Hamrah.ClientFixture -c Release --no-restore` and `dotnet tests/Hamrah.ClientFixture/bin/Release/net11.0/Hamrah.ClientFixture.dll`. In another shell set `HAMRAH_FIXTURE` to the printed directory. Keep it private. Do not copy test mail or metadata into reports.

The browser runner waits for the initial unauthenticated session response and the editable account username field. It enters the synthetic username and verifies the value before submitting the form.

The connected routines check creates and checks in to a daily habit on Android and pauses a focus session. Web reads the check-in and paused version from the shared workspace, resumes and stops the timer. The final Android read verifies the single date and stopped session. Guest routines do not participate in this exchange.

1. From `web` run `node live/connected.mjs`. Use `HAMRAH_BROWSER=chrome` for an installed Chrome.
2. Create an empty `stop` file in the fixture directory. Restart the host and update `HAMRAH_FIXTURE`. This separates rate limit windows.
3. With `HAMRAH_VERIFY_WEB` unset, run `./gradlew --no-daemon :app:testDebugUnitTest --rerun --tests hamrah.LiveConnectionTest` in `android`. Use `gradlew.bat` on Windows.
4. In `web` run `node live/connected.mjs --android` on the same host. Set `HAMRAH_VERIFY_WEB=1` and repeat the Gradle command. Check for one executed test and zero skips in each XML report. The regular unit suite skips this opt-in test without a fixture.
5. Stop the fixture as above. It also times out after 40 minutes. Dispose of the test database. Use a fresh run after any interrupted registration.

## Delivery and recovery

No database or Room schema change. Roll out the host contract first, then the clients. Preserve guest stores, approved queues, aliases and server keys when rolling back. Keep the compatible host available until pending imports are reconciled. A lost reply is not a reason to create a new purchase. See the [operator handoff](../deploy/README.md) for staging checks.

## R3.2 and R3.3 compatibility run

With web 6316ced, Android b326dad and the P1.4 host on disposable PostgreSQL 18, the Android test client, real Chrome and a second Android client instance completed the paired round trip. This Windows loopback check exercised login, capabilities, snapshot, changes, guest import, receipt reconciliation and routine updates. It did not trigger a physical restore or upload private writing. See [web review](web-restore-generation.md) and [Android review](android-restore-review.md) for injected interruptions. Linux container checks run separately in CI. The P1.4 server additionally requires the [private writing migration](104-writing-storage.md).
