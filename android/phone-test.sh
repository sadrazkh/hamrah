#!/usr/bin/env bash
# Runs the offline guest tests on a disposable emulator without a network. Usage: phone-test.sh <Android API level>
set -euo pipefail
: "${RUNNER_TEMP:?Disposable GitHub runner required}"
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
api=${1:?Android API level}
export ANDROID_AVD_HOME ANDROID_SERIAL=emulator-5554
ANDROID_AVD_HOME=$(mktemp -d "$RUNNER_TEMP/phone.XXXXXXXX")
echo no | avdmanager create avd -n HamrahPhone -d pixel -k "system-images;android-$api;google_apis;x86_64"
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd HamrahPhone -port 5554 -memory 3072 -cores 2 -no-window -no-snapshot -no-audio \
  -no-boot-anim -gpu swiftshader_indirect -camera-back none >"$ANDROID_AVD_HOME/boot.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
booted() { [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; }
for i in {1..120}; do
  kill -0 "$pid" || { tail -30 "$ANDROID_AVD_HOME/boot.log"; exit 1; }
  if booted; then break; fi
  sleep 3
done
booted
[[ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" == "$api" ]]
adb shell svc wifi disable
adb shell svc data disable
adb install android/app/build/outputs/apk/debug/app-debug.apk
adb install android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb logcat -c
result="$ANDROID_AVD_HOME/result.txt"
timeout 600 adb shell am instrument -w -e class hamrah.PhoneTest,hamrah.PersianPhraseTest,hamrah.GuestStoreTest \
  app.hamrah.guest.test/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' | tee "$result" || true
# The runner exits with zero after a failed test, so only its closing line counts.
if ! grep -qE '^OK \([1-9][0-9]* tests?\)' "$result"; then
  adb logcat -d -b crash | tail -40 | tee -a "$result"
  detail=$(grep -vE '^\s*(at |$)' "$result" | head -c 3500 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=Android API $api::$detail"
  exit 1
fi
