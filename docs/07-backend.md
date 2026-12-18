# Backend architecture and technology rationale

**Status** — D-020 through D-024 select C#, a modular monolith, PostgreSQL, double entry and optional custom sync.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Deployment model

A single application and PostgreSQL instance keep confirmation, ledger rows, task occurrence, draft consumption and receipt atomic. Separate modules by ownership and dependency rules. Simple unstructured monoliths start quickly but allow cross-feature writes. Microservices isolate scaling and failures but introduce distributed coordination and operational overhead. Extract services only after measured pressure, clear ownership and a recovery design. Speech processing is a candidate for an isolated worker.

## Stack comparison

| Option | Strength | Cost for this project |
|---|---|---|
| ASP.NET Core | Existing C# skills, typed contracts, MVC, Identity and integrated workers | Keep EF mappings and migration versions aligned. |
| Node.js with TypeScript | Familiarity across web and server, broad integration ecosystem | Separate CPU-intensive tasks and preserve exact money beyond JS numeric precision. |
| Go | Small deployable processes and explicit concurrency | Additional implementation work for identity, data access and team onboarding. |
| Python with FastAPI | Useful model tooling and experiments | Requires another runtime and contract discipline. Keep behind an adapter if needed. |
| PostgreSQL | Relational integrity, transactions, partial indexes, structured JSON and recovery | Requires tested upgrades, monitoring and restore drills. |
| SQL Server | Mature .NET integration | Different hosting, tooling and licensing trade-offs. |
| SQLite | Appropriate installation-local store | Single-writer constraints for a shared service. |
| MongoDB | Flexible documents | Cross-document accounting and relational constraints require additional application logic. |

## Ownership and execution

Access owns identities, devices, spaces, permissions and imports. Finance owns accounts, obligations, postings and budgets. Planning owns schedules and private records. Assistant owns captures, proposals and review state. Sync owns revisions, receipts and recovery. Delivery owns Telegram input, outbox and notifications. Billing owns entitlements independently of the personal ledger. Providers use bounded adapters with no direct database writes.

Controllers and bot adapters authenticate, map requests and call the same workflows. The outer command owns authorization, validation and the shared transaction. Commit balanced entries and revisions before any external notification. Serve current reports through authorized read models, with explicit freshness and no hidden writes. Keep metrics free of personal content.

## Implementation sequence

Start with conformance fixtures and local guest clients, then deploy the host, migrations and access boundary. Add sync, finance, planning and assistant participants before exposing connected confirmations. Verify the coffee expense, internal transfer, lending, collection and planned repair examples against the ledger spec. Add recovery and failure tests before enabling real transfers. Production capacity, external inference and channel rollout remain separate decisions.

## Related artifacts

- [16-backend-design.md](16-backend-design.md)
- [11-domain.md](11-domain.md)
- [13-erd.html](13-erd.html)
- [08-sync.md](08-sync.md)
- [09-ledger.md](09-ledger.md)
- [15-backend-options.md](15-backend-options.md)
- [17-module-map.json](17-module-map.json)
- [19-api-contracts.md](19-api-contracts.md)
- [03-ai.md](03-ai.md)
- [30-physical-design.md](30-physical-design.md)

## Technical references

- [learn.microsoft.com — common web application architectures](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures)
- [learn.microsoft.com — distributed data management](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/architect-microservice-container-applications/distributed-data-management)
- [learn.microsoft.com — event sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)
- [learn.microsoft.com — cqrs](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs)
- [learn.microsoft.com — overview](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/openapi/overview?view=aspnetcore-11.0)
- [www.typescriptlang.org — basic types](https://www.typescriptlang.org/docs/handbook/2/basic-types.html)
- [go.dev — compile install](https://go.dev/doc/tutorial/compile-install)
- [fastapi.tiangolo.com — features](https://fastapi.tiangolo.com/features/)
- [dotnet.microsoft.com — dotnet core](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core)
- [www.nuget.org — 11.0.0](https://www.nuget.org/packages/Npgsql.EntityFrameworkCore.PostgreSQL/11.0.0)
- [www.postgresql.org — licence](https://www.postgresql.org/about/licence/)
- [www.postgresql.org — versioning](https://www.postgresql.org/support/versioning/)
- [www.postgresql.org — ddl constraints](https://www.postgresql.org/docs/18/ddl-constraints.html)
- [learn.microsoft.com — editions and components of sql server 2025](https://learn.microsoft.com/en-us/sql/sql-server/editions-and-components-of-sql-server-2025?view=sql-server-ver17)
- [www.sqlite.org — whentouse](https://www.sqlite.org/whentouse.html)
- [www.mongodb.com — transactions](https://www.mongodb.com/docs/manual/core/transactions/)
- [learn.microsoft.com — choosing a testing strategy](https://learn.microsoft.com/en-us/ef/core/testing/choosing-a-testing-strategy)
- [developer.mozilla.org — MAX SAFE INTEGER](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER)
- [www.postgresql.org — datatype datetime](https://www.postgresql.org/docs/18/datatype-datetime.html)
- [core.telegram.org — webapps](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
- [owasp.org — 0xa1 broken object level authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/)
- [learn.microsoft.com — hosted services](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/host/hosted-services?view=aspnetcore-11.0)
- [docs.aws.amazon.com — transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)
