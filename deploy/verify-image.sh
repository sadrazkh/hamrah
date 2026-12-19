#!/usr/bin/env bash
# Run only on an isolated Linux Docker host. Never connects to an existing database.
set -Eeuo pipefail
phase=database
trap 'echo "::error::Verification failed in $phase at line $LINENO"' ERR
suffix=$(openssl rand -hex 6)
db="hamrah-db-$suffix"
app="hamrah-app-$suffix"
image="hamrah:test-$suffix"
cleanup() {
  docker rm -f "$app" "$db" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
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
phase=http
docker run -d --network host -e DATABASE_DSN -e PORT=18081 --name "$app" "$image" >/dev/null
url=http://127.0.0.1:18081
curl --retry 12 --retry-connrefused --retry-delay 1 -fsS "$url/health/live"
curl -fsS "$url/health/ready"
# Consume each response to EOF. With pipefail, grep -q can close a large worker
# early and make a successful HTTP transfer fail with curl exit 23.
curl -fsS "$url/" | grep -F 'Hamrah' >/dev/null
curl -fsS "$url/app.webmanifest" | grep -F 'standalone' >/dev/null
curl -fsS "$url/sw.js" | grep -F 'hamrah-shell' >/dev/null
phase=outage
docker stop "$db" >/dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' "$url/health/ready")" = 503
curl -fsS "$url/health/live"
curl -fsS "$url/" | grep -F 'Hamrah' >/dev/null
