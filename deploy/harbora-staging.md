# Harbora staging runbook for Hamrah v0.2.0-alpha.2

Use this for A1.2 with disposable accounts and synthetic content. The [pre-release](https://github.com/sadrazkh/hamrah/releases/tag/v0.2.0-alpha.2) targets `51ec06222c3e775f7c0b483d69bbc43ba1c79ded` ([build](https://github.com/sadrazkh/hamrah/actions/runs/51311428511)). This document describes an operator procedure. No VPS acceptance is implied. Relative links assume a full checkout. The release ZIP is a build context.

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
tag=v0.2.0-alpha.2
zip="hamrah-harbora-$tag.zip"
base="https://github.com/sadrazkh/hamrah/releases/download/$tag"
curl -fsSL "$base/$zip" -o "$zip"
curl -fsSL "$base/SHA256SUMS.txt" -o SHA256SUMS.txt
printf '%s  %s\n' e550e5aa54627811ad76433098c7676e89ddcd109c6abd6e2e0a5af0d8e5cddf "$zip" | sha256sum --strict -c -
grep -F "$zip" SHA256SUMS.txt | sha256sum --strict -c -
unzip -q "$zip" -d build
cd build
test -f Dockerfile && test -f harbora.yml && test -d server/src && test -d web
```

Stop on a mismatch. The newer checkout also provides an offline archive check where available. Fetch the annotated tag locally and follow [preflight](preflight.md) from the repository root with the checksum file beside the ZIP. The [Dockerfile](../Dockerfile) builds the web bundle and .NET host together. Never upload the APK, static web ZIP or GitHub auto-generated source archive as the service.

## 3. Create the app without starting it

In [Apps → Create](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Web/Views/Apps/Create.cshtml) select the staging project and environment. Choose **Harbora CLI** (upload source). Verify the slug under advanced settings before saving.

| Setting | Value |
| --- | --- |
| Name and slug | `hamrah-staging` for this example |
| Type and scale | Web, one replica |
| Domain | Dedicated hostname without scheme or path |
| Root, build context, Dockerfile | Blank root, `.`, `Dockerfile` |
| Container port | `8080` on the private network |
| Start command | Leave blank to retain `dotnet Hamrah.Host.dll` |
| Release task | Leave blank for the separate migration below |
| Automatic deployments | Off |

In **Volumes** enter `/keys` under **Path inside the container**, choose **Add storage** and protect the volume. Verify its exact node and name in Harbora before initial deployment. Require encrypted underlying storage and a recoverable backup of this key ring. Keep the same volume across deployments. Mounting over `/app` hides the binaries.

## 4. Prepare PostgreSQL and migrate once

The [database check](../server/src/Hamrah.Persistence/Database.cs) requires PostgreSQL **18** and current migrations. The upstream [service catalog](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Services/ServiceCatalog.cs) includes PostgreSQL 16 and 15. Inspect the installed catalog. If 18 is unavailable, provision a separate private PostgreSQL 18 service on the staging network. Never reuse the panel database or publish port 5432.

1. For the [official PostgreSQL 18 image](https://github.com/docker-library/docs/blob/master/postgres/README.md#pgdata), mount persistent storage at `/var/lib/postgresql`. Its default data directory is `/var/lib/postgresql/18/docker`. Changing an older service tag while retaining a mount at `/var/lib/postgresql/data` can strand data. Verify `SHOW server_version_num` returns 180000 through 189999 and `SHOW data_directory` resolves inside the persistent mount. Prove persistence by recreating a disposable test container before onboarding data.
2. Create a dedicated database, a migration identity that can own its schemas and a separate restricted runtime login. Verify a restorable database backup before an upgrade. Avoid automatic attachment that injects privileged database credentials into the application.
3. The [Harbora release task](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Deployments/DeploymentPipeline.cs) inherits application environment and network without app volumes. Keep the migration credential outside this environment. On the trusted Docker node, supply `STAGE_NETWORK` and an absolute `MIGRATION_ENV_FILE` outside the build context, owner-only mode 0600, containing only `ConnectionStrings__DefaultConnection` for the migration login. From the verified extracted root run one migration job.

```bash
image=hamrah-stage-migrate:v0.2.0-alpha.2
docker build --file Dockerfile --tag "$image" .
docker image inspect --format '{{.Id}}' "$image"
docker run --rm --network "${STAGE_NETWORK:?}" \
  --env-file "${MIGRATION_ENV_FILE:?}" "$image" dotnet Hamrah.Host.dll migrate
```

Require exit zero. Remove the temporary credential file through the operator's secret management procedure. The panel will build independently from the same archive, so record both image IDs. Normal startup never migrates. Verify `__ef_migrations_history` per schema in order of access, planning, finance, assistant and sync. On failure inspect which modules completed before retrying the same version. Do not edit migration history.

Grant runtime CONNECT, schema USAGE, migration history SELECT and only the reviewed application permissions in [deployment notes](README.md), [finance](../docs/43-finance.md), [planning](../docs/44-planning.md), [assistant](../docs/46-assistant.md) and [closure](../docs/closure.md). Keep DDL, direct ledger mutations outside the approved grants and erasure privileges out of the runtime role.

For a **new, empty** key volume only, have the operator confirm its exact Docker name in `KEY_VOLUME` on the selected node. If Harbora provisions it lazily, coordinate initial creation with the operator. Verify the volume already exists before changing ownership. Skip initialization on an upgrade.

```bash
docker volume inspect "${KEY_VOLUME:?}" >/dev/null
docker run --rm --user 0:0 --network none \
  --mount "type=volume,src=$KEY_VOLUME,dst=/keys" "$image" \
  sh -ec 'test -z "$(ls -A /keys)" && chown "$APP_UID" /keys && chmod 700 /keys'
```

## 5. Configure runtime and ingress

Under [app details → Environment Variables](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Web/Views/Apps/Details.cshtml), add the following runtime values. Leave build availability off. Use the secret checkbox for the database string.

| Key | Staging value |
| --- | --- |
| `ASPNETCORE_ENVIRONMENT` | `Staging`, with no conflicting `DOTNET_ENVIRONMENT` |
| `ConnectionStrings__DefaultConnection` | `Host=<private-dns>;Port=5432;Database=<stage-db>;Username=<runtime-role>;Password=<secret>` using Npgsql escaping and the operator's verified TLS settings |
| `KeyRingPath` | `/keys` |
| `TrustedProxy` | Exact IP of the immediate trusted reverse proxy seen by the app |
| `Hints__Enabled`, `Telegram__Enabled`, `Telegram__EnrollmentEnabled`, `Telegram__VoiceEnabled`, `Speech__Enabled`, `TextModel__Enabled`, `Experimental__AccountSuspension` | Set each separately to `false` |

Remove competing `DATABASE_DSN` values. The explicit connection string wins and `DATABASE_URL` alone is insufficient. Keep SMTP and external provider credentials absent. To try hosted speech later, follow [the speech settings](speech/README.md). Confirm the app can reach the private database hostname from its own network.

Under **Domains**, verify DNS and TLS. Route the entire HTTPS origin to the same HTTP container port 8080. Preserve Host, method, Authorization, cookies and `X-CSRF-Token`. The trusted ingress must replace client-supplied forwarding headers with accurate `X-Forwarded-For` and `X-Forwarded-Proto: https`. Check the [host configuration](../server/src/Hamrah.Host/Api.cs) if the proxy IP changes. Keep direct container access private. Bypass caching and HTML fallback for `/v1/` and `/health/`. Serve the PWA at the root.

Where supported set the health path to `/health/ready` with at least five seconds timeout. The upstream [probe rule](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/src/Harbora.Infrastructure/Deployments/HealthProbeRule.cs) can accept a root 4xx or a redirect. If the panel only checks `/`, keep access restricted until the explicit checks below pass.

## 6. Deploy once and verify

Choose **one** upload route. In the panel open **A new version**, select the verified ZIP and choose **Send and run it**. This starts a deployment immediately. Alternatively, use a matching [Harbora CLI](https://github.com/sadrazkh/Harbora/blob/94990212317782e2223d3e3043e029ce17858afc/docs/cli-deploy.md) from the extracted root. Use `harbora-cli` if `harbora` is the server recovery tool. Authenticate interactively using a temporary token from **Settings → API Tokens**.

```bash
harbora login
harbora whoami
harbora apps
harbora doctor
# Confirm the panel, workspace and exact slug before running the next command.
harbora deploy hamrah-staging --push
```

The [manifest](../harbora.yml) defaults to `hamrah`. Always supply the staging slug explicitly. Inspect the build, migration evidence, new deployment ID and container status before testing. Use Bash with `STAGE_HOST` set to the verified hostname only. These checks do not follow redirects or print response bodies.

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

Check actual content types for HTML, JavaScript, manifest and JSON. Verify both auth responses are uncached with `Cache-Control: no-store` and failures retain JSON. Inspect locally without saving sensitive headers. Verify the proxy sees HTTPS and app links and secure cookies work.

1. Use the matching APK and a fresh browser profile. Point Android at the HTTPS origin without a path or `/v1`. Create a guest item on each client. Sign up with synthetic credentials and confirm no automatic guest upload.
2. On each channel independently verify login, session refresh, an edit visible to the other signed-in client after sync, then logout. Verify guest changes remain local until explicit import. Confirm no external integration is active.
3. Replace only the app container using the same verified release. Recheck readiness, persistence of the synthetic edit and reuse of the key ring. Preserve pending local edits. Keep device-specific acceptance separate.
4. From a full checkout validate a private, sanitized UTF-8 JSON report with [the validator](staging_report.py). Set `REPORT` to its path. Use only `commit` (the full lowercase source SHA above), `readiness` (integer), boolean observations `root_pwa`, `trusted_proxy`, `api_cached`, `api_failure_html`, `guest_upload`, `external_integrations`, and `channels` containing `android` and `web` objects each with boolean `login`, `refresh`, `edit`, `logout`. Record observations only after performing the checks. Validation alone cannot prove deployment.

```bash
python -c 'from deploy.staging_report import validate;import sys,pathlib;sys.exit(0 if validate(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")) else 1)' "${REPORT:?}"
```

## 7. Diagnose, roll back and hand off

| Symptom | First check |
| --- | --- |
| Build failure | Correct ZIP root, lockfiles, registry connectivity and free disk |
| Gateway failure | App start command, internal port, private network and key volume permissions |
| Live 204, ready 503 | PostgreSQL major, runtime role, private DNS, history permissions and pending migrations |
| Login loop or CSRF error | Exact proxy IP, forwarded scheme, origin, cookies, service worker and cached API responses |
| Data or sessions lost after replacement | Stop changes and verify database mount, database target and key volume on the selected node |

On failure withdraw staging traffic, stop writes and retain the failed deployment ID. For an initial deployment leave the app stopped while investigating. For an upgrade, restore the previous configuration and redeploy the last verified artifact only if it supports the current schema. Otherwise restore the pre-change database backup to a separate isolated instance, verify the matching key ring, assess post-backup writes with the owner and obtain approval before switching targets. Never drop schemas, overwrite the only backup or clear client queues. Repeat the full checks before reopening access.

Hand back the release SHA, deployment ID, UTC check time, sanitized result, outstanding failures and rollback reference. Revoke temporary deployment tokens and permissions. Remove temporary build copies once rollback material is retained. Keep persistent volumes and backup chains intact.
