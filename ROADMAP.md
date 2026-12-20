# Hamrah delivery roadmap

## Current state

Since the first alpha, new accounts use [username and password](docs/69-username.md). A mail provider is optional for the current client flow. Connected [web](docs/73-web-planning.md) and [Android](docs/74-android-planning.md) add reviewed text entry and recurrence. [Monthly limits](docs/72-web-budget.md) remain device-local. See the [current progress update](docs/45-progress.md) for partial acceptance, including disabled experimental suspension. The [handoff](HANDOFF.md) and [execution queue](NEXT_TASKS.md) track remaining work after the first alpha. The phase planner now deducts partial credit. See [cloud payments](docs/86-cloud-dues.md), [voice](docs/90-online-voice.md), [isolated SMS](docs/91-bank-receiver.md) and [private Telegram linking and Today](docs/92-telegram.md) for recent delivery limits.

[Android](docs/60-android-queue.md) and [web](docs/61-web-queue.md) support scoped offline edits and explicit conflict review. [Reports and account policies](docs/63-reports.md) use committed records. Background sync, screen locks and scheduled guest exports are optional on [Android](docs/65-android-protection.md) and [web](docs/64-browser-protection.md). [Worker delivery](docs/62-web-background.md) depends on browser support. Verify actual wake-ups, credential prompts, storage permissions and restore on hardware.

See the [weighted product progress estimate](docs/45-progress.md) for delivered scope, remaining effort and evidence limits.

The guest vertical slice works on Android and the web. Both clients use local storage. Software acceptance covers the shared bilingual scenarios. Device testing belongs to the tester handoff. The C# host supports verified email, web and Android sessions, [recurring tasks and reminders](docs/44-planning.md), [ledger commands](docs/43-finance.md), [text draft review](docs/46-assistant.md) and receipt recovery. The server supports [registered reads](docs/47-reads.md) and [explicit guest transfer](docs/48-guest-import.md) for tasks, wallets, categories, expenses and income. [Both client planners](docs/49-client-transfer.md) prepare previews and deterministic upload parts. The [web account](docs/50-web-connected.md) and [Android account](docs/51-android-connected.md) support explicit transfer or merge of eligible guest tasks and purchases, manual and foreground refresh and [cross-client reconciliation](docs/53-live.md). While connected, either client can complete, reopen or reschedule a cloud occurrence, trash and restore tasks and operate the [personal ledger](docs/56-ledger-clients.md). The visible account pulls on reconnect and during use on [Android](docs/54-android-sync.md) and [web](docs/55-web-sync.md). The [encrypted backup](docs/57-portable-backup.md) also works offline for saved guest records. Guest changes and deletions do not propagate automatically. See [verified scope](docs/42-connected.md) and [local checks](reports/local/README.md).

## Next work

See the [remaining work table](docs/67-phase-planning.md) for priorities, prerequisites and difficulty. Download and open the [standalone phase planner](docs/68-phases.html) to assign phases. Owner plans stay local. See [prerelease checks](docs/66-prerelease.md) for the automated test build.

## Delivery order

| Milestone | Work items | Exit criteria |
|---|---|---|
| Shared baseline | D01, D02 | Deterministic fixtures, schema checks, then parallel client builds. CI currently checks all components. |
| Guest clients | A01–A08, W01–W08, Q01 | Resolve an ambiguous expense independently of a task. Reopen offline and reconcile actual ledger, occurrence and consumption records. Track hardware and installed-PWA tests separately. |
| Server foundations | S01, C01, S02, S03 | S01 and C01 delivered. See [connected delivery](docs/42-connected.md) for email sessions, authorization and sync runtime coverage. |
| Connected workflows | S04–S07 | Finance, planning, assistant and registered reads share permission checks and a single transaction owner. Exercise conflicts and retries. |
| Client integration and operations | A09, W09, S08, O01, Q02 | Explicit preview and opt-in, recovery across clients, crash-safe queue, restore drill and deletion safeguards. |
| Later capabilities | P01–P03 | Benchmark speech, validate consent-based bank SMS and deliver the independent Telegram experience. Keep attachments, analytics, billing and collaboration as separately scoped changes. |

The full [dependency graph](docs/37-work-items.json) and [delivery rules](docs/36-delivery.md) describe planned work. Check [decisions](docs/01-product.md) before treating a proposal as approved. Deployment targets the owner's Harbora installation. See [operator instructions](deploy/README.md). Real deployment, production signing, a stable passkey domain and hardware benchmarks remain separate handoffs.
