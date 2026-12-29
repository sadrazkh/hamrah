# Harbora staging runbook

Follow the sections in order to go from an empty server to a first signed-in account. Use disposable accounts and synthetic content for A1.2. This document describes an operator procedure. No VPS acceptance is implied. Relative links assume a full checkout. The release ZIP is a build context.

Use a release published after `v0.2.0-alpha.2`. That release has no [runtime grants file](../server/src/Hamrah.Host/runtime-grants.sql) in its image, accepts one proxy address only and does not report missing settings through readiness.

| Order | Step | Done when |
| --- | --- | --- |
| 1–2 | Access and verified build input | The checksum matches |
| 3 | PostgreSQL 18, two roles, one database | The runtime role can connect and owns nothing |
| 4 | Image, migration, grants, key volume | Migration and grants exit zero |
| 5–6 | Panel app, settings, proxy | Values entered, traffic still restricted |
| 7 | First deployment and health | `/health/ready` returns 204 |
| 8 | First account | Both clients show the same synthetic item |
| 9–10 | Upgrade, rollback, diagnosis | Kept for later |

## 1. Confirm access and isolate the environment

- Record the installed Harbora version (`GET /api/v1/version`), staging project, environment, app slug, node, private network, intended HTTPS hostname and previous deployment ID. Compare the installed panel to [Harbora 9499021](https://github.com/sadrazkh/Harbora/tree/94990212317782e2223d3e3043e029ce17858afc). Stop if the target or network is ambiguous.
- Have the owner create an isolated staging environment, configure DNS and grant temporary app deployment and status access. Prefer owner-entered runtime secrets. Harbora's `apps.env` can reveal values. Use a secure channel for access, never a chat message or issue. Have the infrastructure operator perform the node and database steps below. No VPS root password or shared panel administrator login is required by the app deployer.
- Reserve a dedicated hostname with A and, only where supported, AAAA pointing to the ingress. Check DNS, HTTPS certificate provisioning and restricted tester access. Keep the staging route away from production traffic. Allow the builder to reach Docker Hub, MCR, npm and NuGet. Check available space for the build, persistent data and a rollback copy.
- Keep a private change record with UTC time, source hash, image IDs, database backup reference and previous configuration revision. Omit secrets, request bodies, cookies, addresses of private infrastructure and raw logs from published evidence.

## 2. Verify the build input

Run in Bash on the trusted build host with curl, unzip and GNU coreutils. Keep the extracted directory clean.

```bash
set -euo pipefail
work=$(mktemp -d)
cd "$work"
tag="${HAMRAH_TAG:?}"   # for example v0.2.0-alpha.5
zip="hamrah-harbora-$tag.zip"
base="https://github.com/sadrazkh/hamrah/releases/download/$tag"
curl -fsSL "$base/$zip" -o "$zip"
curl -fsSL "$base/SHA256SUMS.txt" -o SHA256SUMS.txt
grep -F "$zip" SHA256SUMS.txt | sha256sum --strict -c -
unzip -q "$zip" -d build
cd build
test -f Dockerfile && test -f harbora.yml && test -d web
test -f server/src/Hamrah.Host/runtime-grants.sql
```

Stop on a mismatch. The manifest comes from the same place as the ZIP, so it proves an intact download, not its origin. For origin, fetch the annotated tag in a trusted checkout and follow [preflight](preflight.md) with the checksum file beside the ZIP. Record the commit it prints. The [Dockerfile](../Dockerfile) builds the web bundle and .NET host together. Never upload the APK, static web ZIP or GitHub auto-generated source archive as the service.

## 3. Create PostgreSQL, the roles and the database

The [database check](../server/src/Hamrah.Persistence/Database.cs) requires PostgreSQL **18** and current migrations. The upstream [service catalog](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Services/ServiceCatalog.cs) includes PostgreSQL 16 and 15. Inspect the installed catalog. If 18 is unavailable, provision a separate private PostgreSQL 18 service on the staging network. Never reuse the panel database or publish port 5432.

For the [official PostgreSQL 18 image](https://github.com/docker-library/docs/blob/master/postgres/README.md#pgdata), mount persistent storage at `/var/lib/postgresql`. Its default data directory is `/var/lib/postgresql/18/docker`. Changing an older service tag while retaining a mount at `/var/lib/postgresql/data` can strand data. Verify `SHOW server_version_num` returns 180000 through 189999 and `SHOW data_directory` resolves inside the persistent mount. Prove persistence by recreating a disposable test container before onboarding data.

Two logins keep the running host away from the schema. `hamrah_owner` owns the database, migrates and applies grants. `hamrah_runtime` is the only login the application receives. Neither is a superuser. Connect once as the database administrator with `psql` and run this. Role names are examples. If you rename `hamrah_runtime`, replace it in the grants file too.

```sql
CREATE ROLE hamrah_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE hamrah_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE DATABASE hamrah OWNER hamrah_owner;
REVOKE ALL ON DATABASE hamrah FROM PUBLIC;
```

Set both passwords with `\password hamrah_owner` and `\password hamrah_runtime`. The client hashes them first, so the clear text reaches neither the shell history nor the server log. Use two long random values and store them in the operator's secret manager. Do not use a feature that attaches an administrator credential to the application.

## 4. Migrate, grant and prepare the key volume

Work on the trusted Docker node from the verified extracted root. Keep the owner credential out of the application environment. The [Harbora release task](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Deployments/DeploymentPipeline.cs) inherits that environment, so leave it unused. Create two files outside the build context, readable by their owner only (mode 0600).

| File variable | Content |
| --- | --- |
| `MIGRATION_ENV_FILE` | `ConnectionStrings__DefaultConnection=Host=<private-dns>;Port=5432;Database=hamrah;Username=hamrah_owner;Password=<secret>` |
| `PSQL_ENV_FILE` | `PGHOST`, `PGPORT`, `PGDATABASE=hamrah`, `PGUSER=hamrah_owner` and `PGPASSWORD`, one per line without quotes |

```bash
set -euo pipefail
image="hamrah-stage:$tag"
docker build --file Dockerfile --tag "$image" .
docker image inspect --format '{{.Id}}' "$image"
docker run --rm --network "${STAGE_NETWORK:?}" \
  --env-file "${MIGRATION_ENV_FILE:?}" "$image" dotnet Hamrah.Host.dll migrate
docker run --rm "$image" cat runtime-grants.sql > "$work/runtime-grants.sql"
docker run --rm -i --network "$STAGE_NETWORK" --env-file "${PSQL_ENV_FILE:?}" postgres:18 \
  psql -X -q -v ON_ERROR_STOP=1 < "$work/runtime-grants.sql"
```

Require exit zero from both. Run them in this order **after every migration**, because a new table has no privileges until the matching file is applied. The file belongs to the image it came from, clears older privileges first and can be repeated safely. Normal startup never migrates and never grants. If a migration fails, see which modules completed in the `__ef_migrations_history` table of `access`, `planning`, `finance`, `assistant` and `sync`, fix the cause and repeat the same command. Do not edit migration history. Remove both credential files through the operator's secret procedure.

Check the runtime login. It must see the history and must be refused the ledger write.

```sql
-- Connected as hamrah_runtime. Expect a number, then "permission denied for table entry".
SELECT count(*) FROM access.__ef_migrations_history;
DELETE FROM finance.entry;
```

`KeyRingPath` holds the keys that protect sync cursors and browser form tokens. Without a persistent volume every redeployment breaks both. For a **new, empty** volume only, confirm its exact Docker name in `KEY_VOLUME` on the selected node and give it to the service user. If Harbora creates it lazily, do this after section 5 and before the first deployment. Skip it on an upgrade.

```bash
docker volume inspect "${KEY_VOLUME:?}" >/dev/null
docker run --rm --user 0:0 --network none \
  --mount "type=volume,src=$KEY_VOLUME,dst=/keys" "$image" \
  sh -ec 'test -z "$(ls -A /keys)" && chown "$APP_UID" /keys && chmod 700 /keys'
```

## 5. Create the app without starting it

In [Apps → Create](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Web/Views/Apps/Create.cshtml) select the staging project and environment. Choose **Harbora CLI** (upload source). Verify the slug under advanced settings before saving.

| Setting | Value |
| --- | --- |
| Name and slug | `hamrah-staging` for this example |
| Type and scale | Web, one replica |
| Domain | Dedicated hostname without scheme or path |
| Root, build context, Dockerfile | Blank root, `.`, `Dockerfile` |
| Container port | `8080` on the private network |
| Start command | Leave blank to retain `dotnet Hamrah.Host.dll` |
| Release task | Leave blank. Migration and grants already ran in section 4 |
| Automatic deployments | Off |

In **Volumes** enter `/keys` under **Path inside the container**, choose **Add storage** and protect the volume. Verify its exact node and name in Harbora before initial deployment. Require encrypted underlying storage and a recoverable backup of this key ring. Keep the same volume across deployments. Mounting over `/app` hides the binaries. The panel builds independently from the same archive, so record both image IDs.

## 6. Configure runtime and ingress

Under [app details → Environment Variables](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Web/Views/Apps/Details.cshtml), add the following runtime values. Leave build availability off. Use the secret checkbox for the database string.

| Key | Staging value |
| --- | --- |
| `ASPNETCORE_ENVIRONMENT` | `Staging`, with no conflicting `DOTNET_ENVIRONMENT` |
| `ConnectionStrings__DefaultConnection` | `Host=<private-dns>;Port=5432;Database=hamrah;Username=hamrah_runtime;Password=<secret>` using Npgsql escaping and the operator's verified TLS settings |
| `KeyRingPath` | `/keys` |
| `TrustedProxy` | Address of the reverse proxy as the app sees it. One or more exact IPs or CIDR networks separated by commas |
| `Hints__Enabled`, `Telegram__Enabled`, `Telegram__EnrollmentEnabled`, `Telegram__VoiceEnabled`, `Speech__Enabled`, `TextModel__Enabled`, `Experimental__AccountSuspension` | Set each separately to `false` |

Remove competing `DATABASE_DSN` values. The explicit connection string wins and `DATABASE_URL` alone is insufficient. Keep SMTP and external provider credentials absent. To try hosted speech later, follow [the speech settings](speech/README.md). Confirm the app can reach the private database hostname from its own network.

Find the proxy address on the node. `docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' <proxy-container>` prints its current addresses. Use the one on the network it shares with the app. A container address can change when the proxy is recreated. Either pin it, or use the subnet printed by `docker network inspect --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' <shared-network>`. With a subnet every container on that network can claim HTTPS and a client address, so use one that only the proxy and the app share. Host names are refused, and one unusable entry disables the whole list.

Outside Development and Testing the host reports a missing or unusable `TrustedProxy` or `KeyRingPath` once at startup and keeps `/health/ready` at 503. It cannot detect a well-formed address that belongs to another machine. The `csrf` probe below does.

Under **Domains**, verify DNS and TLS. Route the entire HTTPS origin to the same HTTP container port 8080. Preserve Host, method, Authorization, cookies and `X-CSRF-Token`. The trusted ingress must replace client-supplied forwarding headers with accurate `X-Forwarded-For` and `X-Forwarded-Proto: https`. Pass the [browser policy headers](../docs/42-connected.md#browser-response-headers) through unchanged and add no second policy. Keep direct container access private. Bypass caching and HTML fallback for `/v1/` and `/health/`. Serve the PWA at the root.

Where supported set the health path to `/health/ready` with at least five seconds timeout. The upstream [probe rule](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Deployments/HealthProbeRule.cs) can accept a root 4xx or a redirect. If the panel only checks `/`, keep access restricted until the explicit checks below pass.

## 7. Deploy once and verify health

Choose **one** upload route. In the panel open **A new version**, select the verified ZIP and choose **Send and run it**. This starts a deployment immediately. Alternatively, use a matching [Harbora CLI](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/docs/cli-deploy.md) from the extracted root. Use `harbora-cli` if `harbora` is the server recovery tool. Authenticate interactively using a temporary token from **Settings → API Tokens**.

```bash
harbora login
harbora whoami
harbora apps
harbora doctor
# Confirm the panel, workspace and exact slug before running the next command.
harbora deploy hamrah-staging --push
```

The [manifest](../harbora.yml) defaults to `hamrah`. Always supply the staging slug explicitly. Inspect the build, the new deployment ID and container status before testing. Use Bash with `STAGE_HOST` set to the verified hostname only. These checks do not follow redirects or print response bodies.

```bash
set -euo pipefail
origin="https://${STAGE_HOST:?}"
probe() {
  local result
  result=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code} %{content_type}' "$origin$1")
  printf '%s %s\n' "$1" "$result"
  [[ "${result%% *}" == "$2" ]]
}
probe /health/live 204
probe /health/ready 204
probe / 200
probe /sw.js 200
probe /app.webmanifest 200
probe /v1/auth/csrf 200
probe /v1/auth/session 401
```

If `/v1/auth/csrf` returns 403 while both health probes pass, `TrustedProxy` does not match the proxy or the proxy does not send `X-Forwarded-Proto: https`. Then check the headers that browsers rely on.

```bash
curl -sS --max-time 15 -o /dev/null -D - "$origin/" | grep -iE '^(content-security-policy|x-content-type-options|x-frame-options|referrer-policy|strict-transport-security):'
```

Expect all five. `Strict-Transport-Security` appears only when the host recognizes the request as HTTPS.

Check actual content types for HTML, JavaScript, manifest and JSON. Verify both auth responses are uncached with `Cache-Control: no-store` and failures retain JSON. Inspect locally without saving sensitive headers. Verify the proxy sees HTTPS and app links and secure cookies work.

## 8. Create the first account

There is no administrator account and no seed data. The first account is an ordinary one. Mail settings are not needed. A lost password cannot be recovered by email, so store the test credentials.

1. Open the origin in a fresh browser profile and add one guest item. Open the cloud account panel and choose registration. Enter a username of 3 to 32 ASCII letters, digits or underscores and a password of at least 15 characters, then sign in. Confirm that the guest item was not uploaded.
2. Install the matching APK. In the account panel enter the HTTPS origin without a path or `/v1` and sign in with the same account.
3. On each client independently verify session refresh, an edit that appears on the other signed-in client after sync, then logout. Guest changes stay local until an explicit import. Confirm no external integration is active.
4. Replace only the app container using the same verified release. Recheck readiness and the synthetic edit. On the node compare `docker exec <app-container> sh -c 'sha256sum /keys/key-*.xml'` before and after. The same files prove the key volume. Do not publish the output. Preserve pending local edits. Keep device-specific acceptance separate.

From a full checkout validate a private, sanitized UTF-8 JSON report with [the validator](staging_report.py). Set `REPORT` to its path. Use only `commit` (the full lowercase source SHA recorded in section 2), `readiness` (integer), boolean observations `root_pwa`, `trusted_proxy`, `api_cached`, `api_failure_html`, `guest_upload`, `external_integrations`, and `channels` containing `android` and `web` objects each with boolean `login`, `refresh`, `edit`, `logout`. Record observations only after performing the checks. Validation alone cannot prove deployment.

```bash
python -c 'from deploy.staging_report import validate;import sys,pathlib;sys.exit(0 if validate(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")) else 1)' "${REPORT:?}"
```

## 9. Upgrade

1. Read the release notes for new migrations. `v0.2.0-alpha.2` added 16 after `v0.2.0-alpha.1`. `v0.2.0-alpha.3` adds `RefreshRetry` and `TelegramVoice` in Access. `v0.2.0-alpha.4` and `v0.2.0-alpha.5` add none. Assume every later upgrade has some.
2. Take a database backup, prove that it restores, and keep the matching key volume. Record the current image ID.
3. Repeat sections 2 and 4 with the new release and the existing volume: build, migrate, then apply the grants from the new image. Withdraw traffic during the migration unless the release notes say the running version may stay. The new image reports 503 until the migration and grants are complete.
4. Deploy and repeat section 7. Do not run two migrations at once.

## 10. Diagnose, roll back and hand off

| Symptom | First check |
| --- | --- |
| Build failure | Correct ZIP root, lockfiles, registry connectivity and free disk |
| Gateway failure | App start command, internal port, private network and key volume permissions |
| Live 204, ready 503 | First the startup log for `Deployment settings are incomplete`. Then PostgreSQL major, private DNS, pending migrations and grants not applied after the migration |
| Ready 204, every `/v1` call 403 | `TrustedProxy` names another address, or the proxy does not send the HTTPS scheme |
| Ready 204, one action returns 503 | The app log names only the kind of error. `permission denied for table` in the PostgreSQL log means the grants file does not match the image. Apply the file from the running image |
| Login loop or CSRF error | Proxy address, forwarded scheme, origin, cookies, service worker and cached API responses |
| Data or sessions lost after replacement | Stop changes and verify database mount, database target and key volume on the selected node |

On failure withdraw staging traffic, stop writes and retain the failed deployment ID. For an initial deployment leave the app stopped while investigating. For an upgrade, restore the previous configuration and redeploy the last verified artifact only if it supports the current schema. An older image reports ready on a newer schema because it checks only its own migrations, so readiness does not prove compatibility. Leave the newer grants in place. They cover the older tables. Never migrate down. Otherwise restore the pre-change database backup to a separate isolated instance, verify the matching key ring, assess post-backup writes with the owner and obtain approval before switching targets. Never drop schemas, overwrite the only backup or clear client queues. Repeat the full checks before reopening access.

Hand back the release SHA, deployment ID, UTC check time, sanitized result, outstanding failures and rollback reference. Revoke temporary deployment tokens and permissions. Remove temporary build copies once rollback material is retained. Keep persistent volumes and backup chains intact.
