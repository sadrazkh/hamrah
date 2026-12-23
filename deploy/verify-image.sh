#!/usr/bin/env bash
# Run only on an isolated Linux Docker host. Never connects to an existing database.
set -Eeuo pipefail
phase=database
trap 'echo "::error::Verification failed in $phase at line $LINENO"' ERR
suffix=$(openssl rand -hex 6)
db="hamrah-db-$suffix"
app="hamrah-app-$suffix"
image="hamrah:test-$suffix"
baseline_image="hamrah:baseline-$suffix"
key_ring="hamrah-keys-$suffix"
# Pinned first alpha. The server workflow fetches history for the upgrade rehearsal.
baseline=0c32db89322b241ff23a58ed8884fd460c4c21ce
cleanup() {
  docker rm -fv "$app" "$db" >/dev/null 2>&1 || true
  docker volume rm "$key_ring" >/dev/null 2>&1 || true
  docker image rm "$image" "$baseline_image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24)
docker run -d --name "$db" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD \
  -e POSTGRES_DB=hamrah_test postgres:18 >/dev/null
port=$(docker port "$db" 5432/tcp | cut -d: -f2)
export HAMRAH_TEST_DATABASE="Host=127.0.0.1;Port=$port;Database=hamrah_test;Username=postgres;Password=$POSTGRES_PASSWORD"
for i in {1..45}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres
phase=server-tests
(
  cd server
  dotnet restore --locked-mode
  dotnet test Hamrah.slnx -c Release --no-restore
)
phase=build-image
docker build --progress=plain -t "$image" .
# A different, empty database verifies the release command independently of the test suite.
phase=migrations
docker exec "$db" createdb -U postgres hamrah_smoke
export DATABASE_DSN="${HAMRAH_TEST_DATABASE/hamrah_test/hamrah_smoke}"
docker run --rm --network host -e DATABASE_DSN "$image" dotnet Hamrah.Host.dll migrate
docker run --rm --network host -e DATABASE_DSN "$image" dotnet Hamrah.Host.dll migrate
# From here the host uses only the grants file shipped in this image.
phase=runtime-role
runtime_password=$(openssl rand -hex 24)
docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d hamrah_smoke <<SQL
CREATE ROLE hamrah_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '$runtime_password';
REVOKE ALL ON DATABASE hamrah_smoke FROM PUBLIC;
SQL
for i in 1 2; do
  docker run --rm "$image" cat runtime-grants.sql |
    docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d hamrah_smoke
done
export DATABASE_DSN="Host=127.0.0.1;Port=$port;Database=hamrah_smoke;Username=hamrah_runtime;Password=$runtime_password"
phase=http
url=http://127.0.0.1:18081
start_app() {
  docker run -d --network host -e DATABASE_DSN -e PORT=18081 -e TrustedProxy=127.0.0.1 \
    -e KeyRingPath=/keys -v "$key_ring:/keys" --name "$app" "$image" >/dev/null
  curl --retry 12 --retry-connrefused --retry-delay 1 -fsS "$url/health/live" >/dev/null
}
ready_code() {
  curl -sS -o /dev/null -w '%{http_code}' "$url/health/ready"
}
docker volume create "$key_ring" >/dev/null
docker run --rm --user 0:0 -v "$key_ring:/keys" "$image" sh -ec 'chown "$APP_UID" /keys && chmod 700 /keys'
start_app
test "$(ready_code)" = 204
# Consume each response to EOF. With pipefail, grep -q can close a large worker
# early and make a successful HTTP transfer fail with curl exit 23.
curl -fsS "$url/" | grep -F 'Hamrah' >/dev/null
curl -fsS "$url/app.webmanifest" | grep -F 'standalone' >/dev/null
curl -fsS "$url/sw.js" | grep -F 'hamrah-shell' >/dev/null
curl -fsS -D - -o /dev/null "$url/" | grep -i '^content-security-policy:' >/dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' "$url/mini")" = 404
phase=key-ring
curl -fsS -H 'X-Forwarded-Proto: https' "$url/v1/auth/csrf" >/dev/null
key_fingerprints() {
  docker exec "$app" sh -ec 'sha256sum /keys/key-*.xml'
}
initial_keys=$(key_fingerprints)
test -n "$initial_keys"
docker rm -f "$app" >/dev/null
start_app
test "$(ready_code)" = 204
curl -fsS -H 'X-Forwarded-Proto: https' "$url/v1/auth/csrf" >/dev/null
test "$(key_fingerprints)" = "$initial_keys"
docker rm -f "$app" >/dev/null
phase=upgrade-baseline
git archive "$baseline" | docker build --progress=plain -t "$baseline_image" -
docker exec "$db" createdb -U postgres hamrah_upgrade
export DATABASE_DSN="${HAMRAH_TEST_DATABASE/hamrah_test/hamrah_upgrade}"
docker run --rm --network host -e DATABASE_DSN "$baseline_image" dotnet Hamrah.Host.dll migrate
start_app
test "$(ready_code)" = 503
docker rm -f "$app" >/dev/null
phase=upgrade-migrations
if DATABASE_DSN="Host=127.0.0.1;Port=$port;Database=hamrah_upgrade;Username=postgres;Password=invalid-smoke-password" \
  docker run --rm --network host -e DATABASE_DSN "$image" dotnet Hamrah.Host.dll migrate >/dev/null 2>&1; then
  echo 'Invalid migration credential unexpectedly passed'
  exit 1
fi
docker run --rm --network host -e DATABASE_DSN "$image" dotnet Hamrah.Host.dll migrate
docker run --rm --network host -e DATABASE_DSN "$image" dotnet Hamrah.Host.dll migrate
start_app
test "$(ready_code)" = 204
phase=missing-configuration
if docker run --rm "$image" dotnet Hamrah.Host.dll migrate >/dev/null 2>&1; then
  echo 'Missing DSN unexpectedly passed'
  exit 1
fi
phase=outage
docker stop "$db" >/dev/null
test "$(ready_code)" = 503
curl -fsS "$url/health/live"
curl -fsS "$url/" | grep -F 'Hamrah' >/dev/null
