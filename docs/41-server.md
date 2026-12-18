# Local acceptance and server foundations

**Status** — Implemented and tested for the named scenarios. Live Harbora deployment and tester distribution remain with the operator.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Acceptance scope

The initial guest release was followed by 39 passing software cases. Four contract tests, 12 Android logic and storage tests, 13 web unit tests and 10 Chrome tests verified both languages. Chrome closed completely and reopened the same profile after stopping the web host. Android reopened the Room file through a new database instance under Robolectric. Both matched amounts, business dates, posting sides, task times, occurrence counts and item consumption.

Under D-064, physical testing is deferred to testers. Full process termination on Android, Redmi Note 9 cold starts and memory, real storage exhaustion, screen readers and installed-PWA standalone relaunch remain open. See [the tester checklist](../reports/local/README.md).

## S01 historical baseline

For current delivery read [connected delivery](42-connected.md).

| Item | Delivered | Remaining |
|---|---|---|
| S01 | Modular .NET 11 solution, controllers, direct workflows, common transaction ownership and separate Access and Sync projects. | HTTP exposes live and readiness checks and the web shell only. |
| S02 foundations | Identity schema v3 mapping, devices, sessions, revocation and active owner checks. | Sign-in, recovery, grant issuance, renewal and public authorization flows. |
| S03 foundations | One atomic workspace, membership and sync head with a new epoch and zero revision for an existing active user. | Receipts, change stream, snapshot, import and device reconciliation. |
| Delivery | One Docker image, separate release command and Harbora build inputs. | Actual operator deployment on the private VPS. |

## Evidence

- SDK 11.0.101, EF Core and Identity 11.0.1, Npgsql EF provider 11.0.0 and local PostgreSQL 18.4. Locked dependencies and independent schema histories.
- Three architecture checks cover project direction and constructor injection. They do not prove every method body respects ownership.
- Five PostgreSQL tests covered clean initialization and upgrade, passkey column naming, readiness, nullable email uniqueness, valid owner and head, rollback and device ownership and revocation.
- A forced duplicate head failed after the owner flush. Both participants shared one connection and one transaction. Independent reads found no new workspace, membership or head. Removal of the only owner or head failed at commit.
- With a second empty database in a local release build, readiness changed from 503 to 204 after migrations ran twice. The home page, PWA manifest and service worker returned 200. The liveness probe returned 204.
- [GitHub Actions build verification](https://github.com/sadrazkh/hamrah/actions/runs/50376080955) passed the shared, web, Android and Linux server jobs. The Docker smoke check includes database loss. Public APK upload is an optional manual action.

## Difference from the target model

The initial migrations create nine Access tables and one Sync table plus two history tables. Framework string limits apply. A composite user-device FK protects session ownership. Deferred cross-schema guards are installed after the Access tables. The broader physical design is a plan. Health checks validate connectivity and migration state, not the complete cloud workflow.

Next complete C01 for proof, authorization, import preview, interruption and identifier mapping. Never accept a raw owner ID as public proof. Guest records remain on the device even when the deployed host serves the web application. See [server setup](../server/README.md) and [Harbora runbook](../deploy/README.md).

## Related artifacts

- [40-local.md](40-local.md)
- [31-physical-map.json](31-physical-map.json)
- [16-backend-design.md](16-backend-design.md)
- [26-security-design.md](26-security-design.md)
- [19-api-contracts.md](19-api-contracts.md)
