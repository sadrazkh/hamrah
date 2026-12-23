#!/usr/bin/env bash
# Isolated Linux CI runner only. Run from repository root with web/dist built.
set -Eeuo pipefail
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24)
db="hamrah-connected-$(openssl rand -hex 6)"
log=$(mktemp)
output=$(mktemp)
HAMRAH_BACKUP_TEST=$(mktemp -d)
export HAMRAH_BACKUP_TEST
fixture_pid=''
cleanup() {
  if [[ -n "$fixture_pid" ]]; then
    kill -TERM "$fixture_pid" 2>/dev/null || true
    wait "$fixture_pid" || true
  fi
  docker rm -f "$db" >/dev/null 2>&1 || true
  rm -f "$log" "$output" "$HAMRAH_BACKUP_TEST/web.hmrb" "$HAMRAH_BACKUP_TEST/android.hmrb"
  rmdir "$HAMRAH_BACKUP_TEST"
}
trap cleanup EXIT
docker run -d --name "$db" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD \
  -e POSTGRES_DB=hamrah_test postgres:18 >/dev/null
port=$(docker port "$db" 5432/tcp | cut -d: -f2)
export HAMRAH_TEST_DATABASE="Host=127.0.0.1;Port=$port;Database=hamrah_test;Username=postgres;Password=$POSTGRES_PASSWORD"
(
  cd server
  dotnet restore tests/Hamrah.ClientFixture --locked-mode
  dotnet build tests/Hamrah.ClientFixture --no-restore -c Release
)
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres

start_host() {
  (cd server && exec dotnet tests/Hamrah.ClientFixture/bin/Release/net11.0/Hamrah.ClientFixture.dll) > "$log" &
  fixture_pid=$!
  export HAMRAH_FIXTURE=''
  for i in {1..90}; do
    kill -0 "$fixture_pid"
    HAMRAH_FIXTURE=$(sed -n 's/^HAMRAH_FIXTURE=//p' "$log")
    if [[ -n "$HAMRAH_FIXTURE" && -f "$HAMRAH_FIXTURE/run.json" ]]; then return; fi
    sleep 1
  done
  echo '::error::Local fixture did not become ready'
  exit 1
}
stop_host() {
  touch "$HAMRAH_FIXTURE/stop"
  wait "$fixture_pid"
  fixture_pid=''
  : > "$log"
}
# Synthetic accounts only. Name the failed scenario and its last lines on the public run page.
scenario() {
  local name=$1 code=0
  shift
  "$@" 2>&1 | tee "$output" || code=$?
  if (( code )); then
    local detail
    detail=$(grep -vE '^\s*(at |$)' "$output" | tail -n 25 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')
    echo "::error title=Connected scenario failed: $name::$detail"
    return "$code"
  fi
}
in_web() { (cd web && "$@"); }
# Chain every command. Errexit is off inside scenario.
android_round_trip() {
  (
    cd android || exit 1
    local tests=(--tests hamrah.LiveConnectionTest)
    if [[ -z "${HAMRAH_VERIFY_WEB:-}" ]]; then tests+=(--tests hamrah.GuestBackupTest); fi
    ./gradlew --no-daemon :app:testDebugUnitTest --rerun "${tests[@]}" && grep -q 'tests="1" skipped="0" failures="0" errors="0"' \
      app/build/test-results/testDebugUnitTest/TEST-hamrah.LiveConnectionTest.xml
  )
}
unset HAMRAH_VERIFY_WEB
start_host
scenario 'web planning' in_web node live/connected.mjs --planning
stop_host
start_host
scenario 'web guest transfer' in_web node live/connected.mjs
stop_host
# Separate registration runs to avoid sharing a rate limit window.
start_host
scenario 'web backup' in_web node --import tsx live/backup.ts
scenario 'android first pass' android_round_trip
scenario 'web reads android backup' in_web node --import tsx live/backup.ts --read
scenario 'web continues android account' in_web node live/connected.mjs --android
export HAMRAH_VERIFY_WEB=1
scenario 'android second pass' android_round_trip
stop_host
