# Technical specification index

Read [repository instructions](../AGENTS.md) first. Use the [live queue](../NEXT_TASKS.md) for current work and [handoff](../HANDOFF.md) for routing and refresh rules. Use this file to select the minimum additional context for a change. Design editions are independent of protocol and application versions. The current [server report](41-server.md), [local acceptance evidence](../reports/local/README.md) and implementation describe what actually ships.

## Source of truth

| Concern | Read before editing | Acceptance IDs |
|---|---|---|
| Product and user flows | [Decision register](01-product.md), [experience](02-experience.md), [assistant](03-ai.md), [evaluation](05-evaluation.md) | 1–29 |
| Client and server boundaries | [Client architecture](06-architecture.md), [server rationale](07-backend.md) | Device measurements in 06 |
| Replication | [Sync protocol](08-sync.md), [physical trace](32-physical-path.json) | 30–44 |
| Money | [Ledger](09-ledger.md), [domain](11-domain.md) | 45–64 |
| Domain and ownership | [Dictionary](12-dictionary.md), [logical model](14-schema.json), [owner map](17-module-map.json) | 51–64 |
| C# internals | [Options](15-backend-options.md), [implementation contract](16-backend-design.md) | 65–78 |
| Transport | [Options](18-api-options.md), [API spec](19-api-contracts.md), [OpenAPI](20-openapi.json), [schema](21-read.graphql), [operations](22-operations.graphql), [examples](23-examples.json) | 79–94 |
| Access | [Security options](25-security-options.md), [security requirements](26-security-design.md), [policy](27-access-policy.json) | 95–118 |
| PostgreSQL | [Alternatives](29-physical-options.md), [physical spec](30-physical-design.md), [physical map](31-physical-map.json) | 119–134 |
| Delivery | [First flow](34-first-flow.md), [delivery](36-delivery.md), [work items](37-work-items.json), [confirmation traces](39-confirmation-cases.json) | 135–148 |
| Baselines | [Initial guest build](40-local.md), [server milestone](41-server.md), [connected delivery](42-connected.md), [ledger delivery](43-finance.md), [planning delivery](44-planning.md), [connected assistant](46-assistant.md), [registered queries](47-reads.md), [guest import](48-guest-import.md), [client transfer preparation](49-client-transfer.md), [web connection](50-web-connected.md), [Android connection](51-android-connected.md), [account UI](52-account-ui.md), [live acceptance](53-live.md), [Android pulls](54-android-sync.md), [web pulls](55-web-sync.md), [cloud ledger](56-ledger-clients.md), [portable backup](57-portable-backup.md), [Android schedule](58-android-schedule.md), [web schedule](59-web-schedule.md), [Android queue](60-android-queue.md), [Web queue](61-web-queue.md), [worker](62-web-background.md), [financial reports](63-reports.md), [browser protection](64-browser-protection.md), [Android protection](65-android-protection.md), [tagged prereleases](66-prerelease.md), [remaining scope](67-phase-planning.md), [phase planner](68-phases.html), [username access](69-username.md), [experimental suspension](70-suspension.md), [Android budgets](71-android-budget.md), [web budgets](72-web-budget.md), [web planning](73-web-planning.md), [Android planning](74-android-planning.md), [web reminders](75-web-reminders.md), [device alerts](76-device-reminders.md), [extend recurring schedules](77-series.md), [assistant style](78-assistant.md), [web dues](79-web-dues.md), [Android dues](80-android-dues.md), [payment review](81-payment-review.md), [paired approvals](82-joint.md), [external intent classifier](83-model.md), [Android voice](84-voice.md), [bank text](85-sms.md), [cloud dues](86-cloud-dues.md), [web payments](87-web-cloud-dues.md), [Android payments](88-android-cloud-dues.md), [mixed proposals](89-structured.md), [hosted speech](90-online-voice.md), [SMS receiver](91-bank-receiver.md), [Telegram pairing](92-telegram.md), [product progress](45-progress.md), [roadmap](../ROADMAP.md) | Only named evidence |

- [Account entitlements](102-entitlements.md)

- [Cloud closure evidence](closure.md)

- [Private writing contract](100-writing.md)

- [Telegram enrollment and recovery](telegram-enrollment.md)

- [Optional sign-in contracts](103-optional-signin.md)

Run `python docs/check_closure.py`, `python docs/check_optional_signin.py` and `python -m doctest docs/102-entitlements.md` before updating the fixtures. The conformance suite validates the private writing schema against every replay command.

- [PostgreSQL backup rehearsal](../deploy/backup-rehearsal.md)

- [Restore generation and cursor recovery](restore-generation.md)

- [Web recovery after restore](web-restore-generation.md)

- [Guest editing on the web](web-guest-editing.md)

- [Android recovery after restore](android-restore-review.md)

- [Offline editing on Android](android-offline-editing.md)

- [Private writing sync and reviewed transfer](105-writing-api.md)

## Updating a spec

1. Use [the spec template](SPEC_TEMPLATE.md) for a new feature. Preserve existing file names and identifiers. Use explicit status, dependencies, scope, non-goals, invariants, examples, acceptance criteria, rollout and open decisions. Assign new stable IDs instead of renumbering history.
2. Keep owner decisions, implementation proposals and observations distinct. An example limit is provisional until the decision register or executable contract establishes it. If two approved requirements conflict, describe the specific conflict and ask the owner before changing behavior.
3. A schema change requires the domain rule, logical dictionary, owner map, physical model, migration, cross-workspace checks and tests for clean and upgraded databases. Verify the ERD and physical diagrams. Seven installation-only tables have no server owner.
4. A network change requires operation and error schemas, examples, registered reads, permission map, previous-version compatibility and offline replay cases. A new endpoint cannot be inferred from a wire example. Keep the queue on upgrade, rejected access and interrupted import.
5. For finance, use [ledger examples](09-ledger.md) and test atomic failure and duplicate delivery on a real database. For mobile claims, attach actual device data. For cloud claims, specify who can decrypt the data and which copy the retention rule covers.
6. Maintain Persian and English user-facing examples. The Persian HTML reader and prototypes are localized design aids. Keep their user-visible behavior aligned when requirements change. Do not replace localized payload values with English identifiers.
7. Regenerate the data dictionary with `python tools/specs/dictionary.py` after changing the logical schema. After editing work items, run `python tools/specs/check.py --refresh` to refresh English agent briefs in the offline task browser. Maintain Persian display copy separately.
8. Run `python tools/specs/check.py` from the repository root to verify links, ID continuity, dependencies, references, ownership and generated artifacts. Verify contracts and affected builds. Record untested conditions separately. Keep ephemeral output out of product requirements.

## Working across modules

A feature owns its command, validation, domain rules, reads and tests. Only its module maps or writes its tables. Keep tracked entities and `DbContext` private. Host composition may register modules. Controllers and Telegram adapters invoke the same workflows. Use one fresh scope, open connection and transaction per independent command. Verify all participants share the same transaction, then reread through an independent connection after induced failure. External calls run outside the transaction.

Guest storage is independent of the server. No local-to-cloud identity binding without explicit preview and choice. Separate an operation retry, reuse of a consumed draft item and two similar real-world expenses. Never collapse these cases into one deduplication rule.
