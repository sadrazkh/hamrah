# Modular monolith execution contract

**Status** — Approved architecture with a partial implementation. The example tree is a target, not a list of existing projects.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Build baseline

Use the repository-pinned .NET 11 SDK, ASP.NET Core MVC, EF Core and matching design tools. Validate provider compatibility against PostgreSQL 18 with a clean restore and migrations. Use `global.json` for SDK selection, `Directory.Packages.props` for package versions, lock files for reproducibility and a local tool manifest. Never use a package version as an SDK version.

## Dependency graph

| Component | Permitted direction | Duties |
|---|---|---|
| Contracts | No application references | Immutable command types, typed ports, IDs and outcome shapes. No EF, MVC or client persistence. |
| Workflows | Contracts | Coordinate independent domain participants and request a transaction. No direct SQL or module type dependencies. |
| Persistence | Contracts | Connection, transaction, context registration and technical conventions. No domain tables. |
| Modules | Contracts and limited persistence services | Internal EF mappings, invariants, validation, feature handlers and read projections. Never return tracked entities. |
| Host | Composition may reference modules, workflows, persistence and contracts | Bind requests and channels, authenticate, localize, register services and schedule workers. Controllers and workers may not inject a module context. |

[Ownership](17-module-map.json) defines Access, Finance, Planning, Assistant, Sync, Delivery and Billing. Create projects only with real behavior. A database FK between module-owned tables does not permit a project reference or direct write. Install cross-schema constraints only after both owners exist.

## Command pipeline

1. Validate transport, authenticate and resolve the actor, workspace, channel, capabilities and correlation ID. Derive sensitive identity fields server-side. Check request limits and anti-forgery where applicable.
2. Start a fresh DI scope for each independent command. Use the process-wide data source and one scoped open connection. Resolve participating contexts in a deterministic order. Enlist every one via `UseTransaction` in one outer transaction. Do not retry inside a partially executed transaction.
3. Recheck session, membership and object access. Acquire locks in stable order. Check the operation digest, prior receipt, target versions, warning evidence and item consumption. A group is one decision. Unselected items remain intact.
4. Execute the typed handlers sequentially. For a confirmed installment, Finance validates outstanding principal, posts balanced lines and allocates settlement. Assistant records consumption. Planning updates eligible linked state. Sync assigns one revision and constructs the receipt and immutable batch. Delivery stages an outbox intent.
5. Flush owners in dependency order. A successful flush does not mean commit. Check deferred constraints, commit once and only then return success. On failure roll back and discard the scope. On ambiguous commit reread the receipt through a new connection before retrying.
6. Independent commands may return mixed results. A single group either commits all selected effects or none. Never call external providers or send messages inside the transaction.

## Reads, workers and rollout

Build permission-filtered projections without tracking. For cross-module reports use a consistent snapshot or expose freshness. Where a worker takes a lease, claim bounded work under `FOR UPDATE SKIP LOCKED`, complete the claim transaction and send externally with an idempotency key. Compare lease ownership before marking done. Back off and recover abandoned claims.

Deploy schema changes with a dedicated migration role. Give each schema its own history. Test both initial installation and upgrade, include real relational locks and deferred failures, and use an independent connection for assertions. Add compatible readers before writers, preserve queued payloads and defer destructive cleanup. Recovery must not rewrite financial history.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-065 | Reject Finance referencing Planning or domain logic depending on the data framework. Report the offending dependency. |
| AC-066 | Reject a controller or worker directly requesting a module context. |
| AC-067 | For a multi-module payment verify identical connection and transaction objects. Deliberately substituting one must fail. |
| AC-068 | Inject failure after the ledger flush before receipt insertion. Independent reads find no effects. |
| AC-069 | Fail final balance validation. Do not emit success, changes, receipts or delivery. |
| AC-070 | Lose commit response and replay the same operation. Retrieve one stable result. |
| AC-071 | Conflict in command one does not prevent independent valid command two. |
| AC-072 | One invalid selected item aborts an explicit group entirely. |
| AC-073 | A Mini App calendar lock makes an offline proposal stale. Preserve the locked block. |
| AC-074 | A worker dies after claim. Recover after lease expiry and reject the old worker's completion. |
| AC-075 | Migrate both sides of cross-schema references with separate histories. Reject mixed workspaces. |
| AC-076 | A concurrent purchase appears in the snapshot or after its watermark, exactly once. |
| AC-077 | Controller, bot and sync paths produce identical domain outcomes for equal permissions and input. |
| AC-078 | Every server table has one owner. Device-only tables have none. |

## Reference examples from the design baseline

```text
Hamrah.slnx
  src/
    Hamrah.Host/
      Controllers/{Finance,Planning,Sync,Telegram}/
      Filters/
      Workers/
      Composition/
    Hamrah.Contracts/
      Primitives/
      Modules/{Access,Finance,Planning,Assistant,Sync,Delivery}/
    Hamrah.Workflows/
      Commands/{RecordExpense,ConfirmDraft,ConfirmSettlement,ApplyProposal}/
      Queries/{Today,MonthlySummary}/
      Execution/
    Hamrah.Persistence/
      Transactions/
      Participants/
    Modules/
      Hamrah.Access/
      Hamrah.Finance/
        Features/{RecordExpense,Transfer,CorrectEntry,ConfirmSettlement}/
        Domain/{Ledger,Obligations}/
        Persistence/{Configurations,Migrations,Queries}/
        Registration/
      Hamrah.Planning/
      Hamrah.Assistant/
      Hamrah.Sync/
      Hamrah.Delivery/
  tests/
    Hamrah.Domain.Tests/
    Hamrah.Architecture.Tests/
    Hamrah.Integration.Tests/
    Hamrah.Contracts.Tests/
```

## Related artifacts

- [15-backend-options.md](15-backend-options.md)
- [11-domain.md](11-domain.md)
- [08-sync.md](08-sync.md)
- [30-physical-design.md](30-physical-design.md)
- [14-schema.json](14-schema.json)

## Technical references

- [dotnet.microsoft.com — dotnet core](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core)
- [www.nuget.org — 11.0.1](https://www.nuget.org/packages/Microsoft.EntityFrameworkCore/11.0.1)
- [www.nuget.org — 11.0.1](https://www.nuget.org/packages/Microsoft.EntityFrameworkCore.Relational/11.0.1)
- [www.nuget.org — 11.0.1](https://www.nuget.org/packages/Microsoft.EntityFrameworkCore.Design/11.0.1)
- [www.nuget.org — dotnet ef](https://www.nuget.org/packages/dotnet-ef)
- [www.nuget.org — 11.0.0](https://www.nuget.org/packages/Npgsql.EntityFrameworkCore.PostgreSQL/11.0.0)
- [www.nuget.org — 11.0.0](https://www.nuget.org/packages/Npgsql/11.0.0)
- [www.npgsql.org — 11.0](https://www.npgsql.org/efcore/release-notes/11.0.html)
- [www.postgresql.org — versioning](https://www.postgresql.org/support/versioning/)
- [www.nuget.org — 11.0.1](https://www.nuget.org/packages/Microsoft.AspNetCore.OpenApi/11.0.1)
- [learn.microsoft.com — web api](https://learn.microsoft.com/en-us/aspnet/core/web-api/?view=aspnetcore-11.0)
- [www.npgsql.org — basic usage](https://www.npgsql.org/doc/basic-usage.html)
- [www.npgsql.org — Microsoft.EntityFrameworkCore.NpgsqlDbContextOptionsBuilderExtensions](https://www.npgsql.org/efcore/api/Microsoft.EntityFrameworkCore.NpgsqlDbContextOptionsBuilderExtensions.html)
- [learn.microsoft.com — transactions](https://learn.microsoft.com/en-us/ef/core/saving/transactions)
- [learn.microsoft.com — connection resiliency](https://learn.microsoft.com/en-us/ef/core/miscellaneous/connection-resiliency)
- [www.postgresql.org — explicit locking](https://www.postgresql.org/docs/18/explicit-locking.html)
- [www.postgresql.org — transaction iso](https://www.postgresql.org/docs/18/transaction-iso.html)
- [www.postgresql.org — sql select](https://www.postgresql.org/docs/18/sql-select.html)
- [learn.microsoft.com — history table](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/history-table)
- [learn.microsoft.com — applying](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/applying)
- [learn.microsoft.com — choosing a testing strategy](https://learn.microsoft.com/en-us/ef/core/testing/choosing-a-testing-strategy)
