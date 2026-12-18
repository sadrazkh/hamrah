# Hamrah delivery roadmap

## Current state

The guest vertical slice works on Android and the web. Both clients use local storage. Software acceptance covers the shared bilingual scenarios. Device testing belongs to the tester handoff. The C# host has health probes, PostgreSQL migrations, Identity mappings and an internal workspace bootstrap transaction. See [verified scope](docs/41-server.md) and [local checks](reports/local/README.md).

## Delivery order

| Milestone | Work items | Exit criteria |
|---|---|---|
| Shared baseline | D01, D02 | Deterministic fixtures, schema checks, then parallel client builds. CI currently checks all components. |
| Guest clients | A01–A08, W01–W08, Q01 | Resolve an ambiguous expense independently of a task. Reopen offline and reconcile actual ledger, occurrence and consumption records. Track hardware and installed-PWA tests separately. |
| Server foundations | S01, C01, S02, S03 | S01 is implemented. Complete authentication, import and offline mapping contracts before exposing connected features. Finish authorization, device lifecycle, receipts, cursors and snapshots. |
| Connected workflows | S04–S07 | Finance, planning, assistant and registered reads share permission checks and a single transaction owner. Exercise conflicts and retries. |
| Client integration and operations | A09, W09, S08, O01, Q02 | Explicit preview and opt-in, recovery across clients, crash-safe queue, restore drill and deletion safeguards. |
| Later capabilities | P01–P03 | Benchmark speech, validate consent-based bank SMS and deliver the independent Telegram experience. Keep attachments, analytics, billing and collaboration as separately scoped changes. |

The full [dependency graph](docs/37-work-items.json) and [delivery rules](docs/36-delivery.md) describe planned work. Check [decisions](docs/01-product.md) before treating a proposal as approved. Deployment targets the owner's Harbora installation. See [operator instructions](deploy/README.md). Real deployment, production signing, a stable passkey domain and hardware benchmarks remain separate handoffs.
