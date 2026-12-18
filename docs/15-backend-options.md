# C# backend alternatives

**Status** — Architecture decision record for D-033–D-037. Compare on failure behavior, testability and operating cost.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Context

A single confirmation can consume proposals, settle a liability, add a task, advance the workspace revision and enqueue delivery. A rejected item in an explicit group must invalidate the entire group. The implementation needs visible transaction ownership and bounded write access for independent agents.

## Options and decisions

| Concern | Alternatives and trade-offs | Decision |
|---|---|---|
| Structure | Horizontal layers encourage unrelated edits. A project per layer per module multiplies references. Folders alone offer weak compile-time isolation. | One project per module with feature folders, internal implementations and dependency tests. |
| Domain | Always using rich aggregates complicates simple data entry. CRUD alone cannot enforce accounting, consumption and calendar invariants. | Use aggregates for invariants, simple typed handlers elsewhere, ports at external boundaries. |
| Reads and writes | Separate services or databases add replication lag and operating work. Shared tracked models leak mutation. | Separate command and query paths within one deployment and store. |
| EF contexts | A single context eases joins and migrations but makes accidental writes across boundaries easier. Separate connections lose atomicity. | One context and schema per module on a single shared connection and transaction. Coordinate histories and cross-schema constraints explicitly. |
| Persistence | Raw Npgsql everywhere duplicates mappings. Generic repositories hide query shapes and transaction state. | EF Core for mappings and migrations, focused repositories or parameterized SQL for locks and measured hot paths. |
| HTTP | Minimal APIs reduce boilerplate. Third-party endpoint frameworks add dependencies. Controllers provide consistent binding, filters and API conventions. | MVC controllers with explicit request DTOs. Keep rules outside transport. |
| Dispatch | Mediator pipelines centralize conventions but obscure handler order and add dependencies. A custom bus needs its own conventions and maintenance. | Direct injected handlers behind a typed workflow. One explicit owner begins and commits. |
| Events | Inline outbound calls prolong locks. In-memory notifications can disappear. A broker adds delivery and ordering work. | Transactional outbox plus leased workers. Consider a broker after measuring throughput. |
| Reports | Cross-module ORM navigation weakens ownership. Read projections can drift. | Compose explicit read interfaces and add rebuildable projections where justified. |

## Consequences

Use a fresh scope per independent command even in a batch. All participants must be attached before database work. Never run two EF operations in parallel on a connection. Defer effects such as Telegram delivery until commit. Treat unknown commit outcome as a reconciliation problem. Enforce model ownership in CI and test fault paths against PostgreSQL. Reconsider service extraction only if independent load, security boundaries or operational constraints justify coordination overhead.

## Related artifacts

- [16-backend-design.md](16-backend-design.md)
- [07-backend.md](07-backend.md)

## Technical references

- [learn.microsoft.com — common web application architectures](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures)
- [learn.microsoft.com — cqrs](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs)
- [learn.microsoft.com — transactions](https://learn.microsoft.com/en-us/ef/core/saving/transactions)
- [learn.microsoft.com — dbcontext configuration](https://learn.microsoft.com/en-us/ef/core/dbcontext-configuration/)
- [learn.microsoft.com — tracking](https://learn.microsoft.com/en-us/ef/core/querying/tracking)
- [learn.microsoft.com — concurrency](https://learn.microsoft.com/en-us/ef/core/saving/concurrency)
- [learn.microsoft.com — apis](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/apis?view=aspnetcore-11.0)
- [github.com — MediatR](https://github.com/LuckyPennySoftware/MediatR)
- [github.com — Mediator](https://github.com/martinothamar/Mediator)
- [learn.microsoft.com — event sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)
- [www.quartz-scheduler.net — job stores](https://www.quartz-scheduler.net/documentation/quartz-3.x/tutorial/job-stores.html)
- [docs.hangfire.io — index](https://docs.hangfire.io/en/latest/getting-started/index.html)
- [learn.microsoft.com — hosted services](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/host/hosted-services?view=aspnetcore-11.0)
- [dotnet.microsoft.com — dotnet core](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core)
- [www.nuget.org — 11.0.0](https://www.nuget.org/packages/Npgsql.EntityFrameworkCore.PostgreSQL/11.0.0)
- [learn.microsoft.com — what is new](https://learn.microsoft.com/en-us/ef/core/what-is-new/)
- [www.npgsql.org — 10.0](https://www.npgsql.org/efcore/release-notes/10.0.html)
- [www.postgresql.org — versioning](https://www.postgresql.org/support/versioning/)
