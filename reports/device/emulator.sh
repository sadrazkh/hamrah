#!/usr/bin/env bash
set -euo pipefail
: "${RUNNER_TEMP:?Disposable GitHub runner required}"
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export ANDROID_AVD_HOME
ANDROID_AVD_HOME=$(mktemp -d "$RUNNER_TEMP/a3.XXXXXXXX")
export ANDROID_SERIAL=emulator-5554
image='system-images;android-35;google_apis;x86_64'
echo no | avdmanager create avd -n HamrahA3 -k "$image"
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd HamrahA3 -port 5554 -memory 3072 -cores 2   -no-window -no-snapshot -no-audio -no-boot-anim -gpu swiftshader_indirect -camera-back none   >"$ANDROID_AVD_HOME/boot.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..120}; do
  kill -0 "$pid" || { tail -30 "$ANDROID_AVD_HOME/boot.log"; exit 1; }
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; then break; fi
  sleep 3
done
[[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]
[[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ]]
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
[[ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" == 1 ]]
adb install android/app/build/outputs/apk/debug/app-debug.apk
adb install android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb logcat -c
result="$ANDROID_AVD_HOME/instrumentation.txt"
code=0
timeout 420 adb shell am instrument -w -e class hamrah.LowMemoryWorkspaceTest   app.hamrah.guest.test/androidx.test.runner.AndroidJUnitRunner >"$result" || code=$?
cat "$result"
adb logcat -d -b main -v raw -s HamrahA3:I >"$ANDROID_AVD_HOME/commands.txt"
python reports/device/emulator.py "$result" "$ANDROID_AVD_HOME/commands.txt" "$code"
