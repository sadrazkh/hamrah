#!/usr/bin/env bash
# Runs the offline guest tests on a disposable emulator without a network. Usage: phone-test.sh <Android API level>
set -euo pipefail
: "${RUNNER_TEMP:?Disposable GitHub runner required}"
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
api=${1:?Android API level}
export ANDROID_AVD_HOME ANDROID_SERIAL=emulator-5554
ANDROID_AVD_HOME=$(mktemp -d "$RUNNER_TEMP/phone.XXXXXXXX")
result="$ANDROID_AVD_HOME/result.txt"
log="$ANDROID_AVD_HOME/run.log"
# Public runs show annotations to everyone and full logs only to signed-in people, so report the cause there.
report() {
  local detail
  sleep 1 # tee writes the last lines a moment later
  detail=$(tr '\r' '\n' <"$1" | grep -v '^ *$' | tail -c 3500 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=Android API $api at $2::$detail"
}
trap 'report "$log" "line $LINENO"' ERR
set -E
exec > >(tee "$log") 2>&1
echo no | avdmanager create avd -n HamrahPhone -d pixel -k "system-images;android-$api;google_apis;x86_64"
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd HamrahPhone -port 5554 -memory 3072 -cores 2 -no-window -no-snapshot -no-audio \
  -no-boot-anim -gpu swiftshader_indirect -camera-back none >"$ANDROID_AVD_HOME/boot.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
booted() { [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; }
for i in {1..120}; do
  kill -0 "$pid" || { tail -30 "$ANDROID_AVD_HOME/boot.log"; false; }
  if booted; then break; fi
  sleep 3
done
booted
# Services start in their own order. Installing needs the package manager and storage, not only the boot flag.
for i in {1..40}; do
  if adb shell pm path android 2>/dev/null | grep -q '^package:' && adb shell ls /sdcard/ >/dev/null 2>&1; then break; fi
  sleep 3
done
[[ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" == "$api" ]]
# The svc command is killed on Android 8 images, so use airplane mode there. Its broadcast needs root on a test image.
offline() { [[ "$(adb shell dumpsys connectivity)" == *"Active default network: none"* ]]; }
if ((api < 28)); then
  adb root
  adb wait-for-device
fi
for i in {1..20}; do
  if ((api < 28)); then
    adb shell settings put global airplane_mode_on 1 || true
    adb shell am broadcast -a android.intent.action.AIRPLANE_MODE --ez state true >/dev/null || true
  else
    adb shell svc wifi disable || true
    adb shell svc data disable || true
  fi
  sleep 3
  if offline; then break; fi
done
offline || { adb shell settings get global airplane_mode_on; adb shell dumpsys connectivity | head -12; false; }
adb install android/app/build/outputs/apk/debug/app-debug.apk
adb install android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
# Android 8 cannot always clear its log. Old lines only make a failure report longer.
adb logcat -c || true
timeout 600 adb shell am instrument -w -e class hamrah.PhoneTest,hamrah.PersianPhraseTest,hamrah.GuestStoreTest,hamrah.SpeechPhoneTest \
  app.hamrah.guest.test/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' | tee "$result" || true
# The runner exits with zero after a failed test, so only its closing line counts.
if ! grep -qE '^OK \([1-9][0-9]* tests?\)' "$result"; then
  adb logcat -d -b crash | tail -40 | tee -a "$result"
  grep -vE '^\s*(at |$)' "$result" >"$log.short"
  report "$log.short" tests
  exit 1
fi
