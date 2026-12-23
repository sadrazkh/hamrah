# Android low-memory measurement kit

The [architecture protocol](../../docs/06-architecture.md) sets the hardware trial. The [instrumented workload](../../android/app/src/androidTest/kotlin/hamrah/LowMemoryWorkspaceTest.kt) creates a disposable Room database with 5,000 purchases, 10,000 balanced postings and 500 scheduled tasks. It measures 50 task commands through local parsing, preview persistence, explicit approval and a refreshed home read. Alternate fixed Persian and English prompts. The result asserts the starting and ending record counts. Cleanup closes and deletes only the uniquely named test database.

## Reproduce the workload

Build both APKs from `android` with `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`. Run with airplane mode on a disposable emulator or approved tester device. Use the standard debug application ID and select the intended device in ADB before installing.

```sh
adb install app/build/outputs/apk/debug/app-debug.apk
adb install app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -e class hamrah.LowMemoryWorkspaceTest app.hamrah.guest.test/androidx.test.runner.AndroidJUnitRunner
adb logcat -d -s HamrahA3:I
```

Use the `HamrahA3` rows from the current run only. Each successful row uses the same columns as the sheet. Use an instrumentation failure or crash report to classify interrupted attempts. Repeat unattempted trials before concluding the sheet is complete. Never fill them with zero measurements.

## Prepare and validate the worksheet

From the repository root run these commands to create the 70 scheduled rows and summarise a completed run.

```sh
python reports/device/measurement.py > device.csv
python reports/device/measurement.py device.csv
python -m unittest discover -s reports/device -v
```

Use one sheet per build, fixed device and test condition. Enter the build commit, signing profile, device class and Android version, RAM, free storage, locale, power state and run date in the local test report. Cold launches use a force-stopped process and measure until Today is usable. Record 20 attempts on the tester-managed synthetic application workspace. The test database above stays isolated from the application workspace. Before comparing release builds, verify each actual application workspace has the same synthetic load. The instrumented timing measures command operations and excludes seed construction. It does not measure interactively rendered frames or app launch.

Every attempt has a unique phase/attempt key. Enter elapsed milliseconds only for `ok`. Mark a finished functional failure as `failed` and an unexpected terminated process as `crash`, with blank times. Output includes separate counts, successful-sample median and nearest-rank p95. Report background switches, reminder and SMS behavior, cold and warm speech and peak memory alongside the timing sheet per the architecture protocol. Do not copy raw voice, messages, credentials, device IDs or production records into source control.

The kit is A3.1. Physical measurements and comparisons are A3.2. The instrumented test can also run through Robolectric for fixture correctness. Reverting the harness leaves all application data and flows unchanged.

## Disposable emulator gate

The [A3 workflow](../../.github/workflows/a3-emulator.yml) runs on main changes to the harness or by manual dispatch. The [runner](emulator.sh) uses a new API 35 x86_64 AVD with 3072 MiB on a hosted Linux VM. It targets only that emulator, checks airplane mode, disables data and Wi-Fi, installs both debug APKs and invokes one instrumentation class. It publishes no APK or raw log artifact.

The [command validator](emulator.py) requires a passing instrumentation result plus exactly 50 ordered successful payloads. A process crash and an incomplete or failed run both fail the job with distinct reasons. The instrumentation assertions establish database counts. Preserve the full worksheet requirement for A3.2 and never fabricate launch results to complete it. Remove the workflow and runner to retire the gate.

[Run 51317257160](https://github.com/sadrazkh/hamrah/actions/runs/51317257160/job/158531160707) passed the complete emulator gate at commit `2fa9862`. All 25 Persian and 25 English commands succeeded. The initial 5,000 purchases, 10,000 postings and 500 tasks yielded 5,000 purchases, 550 tasks and no remaining drafts. No physical latency or cold-launch observation was collected.
