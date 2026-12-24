# Android app lock, background delivery and backup schedule

Status · Implemented for A09 and guest recovery. The settings are independent and off by default. No new server command, Room migration or file format. See [queue ownership](60-android-queue.md), [portable export](57-portable-backup.md) and [browser differences](64-browser-protection.md).

## Device gate

- Enable or disable after authenticating with the device. Android 11 and later use [BiometricPrompt](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt.Builder) with strong biometrics or the device credential. Earlier supported releases use system credential confirmation. Cancellation, missing credentials and prompt failure cannot enable or bypass a gate.
- A protected activity starts locked, sets FLAG_SECURE and requires proof after at least 60 seconds stopped, measured with elapsed realtime. Lock now immediately removes the main UI. Activity recreation can require another prompt. Local cloud and guest state survive a lock.
- This is a screen lock. Room remains readable to code running as the app. Device credential changes can prevent future unlocks. Keep a separate portable export and its password. The screen lock grants no server access.

## Background ownership

[Maintenance](../android/app/src/main/kotlin/hamrah/protection/Jobs.kt) uses independent [persisted periodic jobs](https://developer.android.com/reference/android/app/job/JobInfo.Builder) with battery-not-low constraints. The OS may delay or skip work. There is no exact alarm or always-running service. Force-stop, battery restrictions and OEM policies can prevent delivery. A device lock or configured app lock blocks unattended jobs. In the latter case open the account screen after unlocking for cloud updates. Scheduled export checks resume when the app is visible.

| Job | Eligibility | Effects |
|---|---|---|
| Cloud 410 | Network, 30-minute requested interval, signed-in owner and matching digest of server origin, owner and workspace | Share the client mutex, pull and drain eligible [reviewed edits](60-android-queue.md). Recheck job lifetime, consent and lock before further dispatch. Preserve receipts for commands already started. |
| Guest 411 | Six-hour check, configured daily or weekly interval elapsed since the last success | Export only the original guest space to a user-selected directory. A resumed unlocked activity checks on entry and every 15 minutes. |

Switching account cannot transfer an existing background grant. Stop the previous schedule and explicitly enable the new account. Background delivery never approves a guest import or a balance warning. A failure leaves the proposal or operation receipt available for recovery.

## Guest export and recovery

1. Choose a password, confirm it, and select a directory through the [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files). Retain read and write permission. Store the tree URI, guest ID and password in an app-private sealed file with a dedicated Android Keystore alias, independent of the cloud session. The app needs the password to run exports unattended.
2. Attempt an immediate export. Serialize scheduled file writes. Always create a new randomly named encrypted file. Read the exact bytes back and verify EOF before advancing the last-success timestamp. On failure attempt to remove only the incomplete file. Preserve older exports. A provider can synchronize its folder externally.
3. A revoked grant, changed space or failed write defers the export. Check the destination and stop then reconfigure as needed. Stop cancels future checks, clears saved settings and attempts to release folder access. Existing files remain. Keep the password separately because reinstalling loses the app's copy. [Replacing the guest data](android-offline-editing.md#replace-or-erase-the-guest-data) with a file from another space stops the schedule and says so before the confirmation. Erasing the guest data stops it too.

## Acceptance and rollback

- [ProtectionTest](../android/app/src/test/kotlin/hamrah/ProtectionTest.kt) checks job independence, persistence, intervals and owner isolation with Robolectric. [DeviceGateTest](../android/app/src/test/kotlin/hamrah/DeviceGateTest.kt) simulates system authentication and verifies startup, the 60-second boundary, missing credentials and immediate lock. Cloud tests cover cancellation during refresh and capability negotiation. [Connected acceptance](53-live.md) uses a second client instance to call the delivery path against the local host.
- On hardware verify enabling and disabling, prompt cancellation, relock after 60 seconds, process death, reboot, airplane mode, revoked folder grant, insufficient space and restoration on another device. Confirm that no new cloud command starts after opt-out. These checks remain open until measured.
- Before downgrade stop both jobs, disable the gate with proof, resolve queued edits and verify a fresh export. Older clients cannot enforce the gate or display this schedule. Do not clear application data to roll back.
