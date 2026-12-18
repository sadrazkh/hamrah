# Physical design alternatives

**Status** — Decision record for D-050–D-057. Validate index and retention proposals against measured workloads.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Options

| Decision | Trade-off and rationale |
|---|---|
| Storage boundary | One PostgreSQL 18 database with module schemas permits a shared transaction and clear ownership. A flat schema obscures ownership. Per-module databases require distributed recovery. A per-user database complicates rollout and reporting. |
| Identity | A shared Guid user record avoids synchronizing two user lifecycles. Keep provider and device state separate. Framework-generated tables still require explicit naming, indexes and retention. |
| Keys | Sequential integers cannot be allocated independently offline. UUIDv4 is compatible but random. UUIDv7 aids locality without serving as a causal clock. Composite workspace keys allow declarative scope checks. |
| Indexing | Start with B-tree and focused unique or partial indexes. Excess indexes amplify write cost. Use JSONB only for bounded, versioned structures. Defer partitioning, BRIN or GIN until workload evidence justifies them. |
| ORM | Fluent EF mappings and controlled migrations keep model changes reviewable. Use explicit SQL for cross-schema constraints, deferred checks, atomic posting and hot paths. Avoid ORM navigation across module ownership. |
| Coordination | A single shared connection and transaction avoid partial outcomes. Targeted locking serializes writes per space. Broader serializable isolation increases retry complexity. Choose consistent snapshots for reads spanning pages. |
| Deployment | Dedicated ordered migrations with independent histories allow a compatible upgrade. Startup migration by every replica risks contention and excessive privileges. Test installation, upgrade and rollback separately. |
| Deletion and recovery | Trash supports user reversal, content-free tombstones prevent resurrection, and point-in-time recovery protects operations. None replaces the other. Bound each retention policy independently. |

## Review triggers

Measure query plans, index growth, slow migrations, head-lock latency, WAL archive lag and restore duration. Revisit sharding or separate stores only if observed scale or isolation requirements exceed this design. Treat device storage as an independently versioned representation. Keep the public API stable across physical changes.

## Related artifacts

- [31-physical-map.json](31-physical-map.json)
- [30-physical-design.md](30-physical-design.md)
- [33-database.html](33-database.html)

## Technical references

- [www.postgresql.org — ddl rowsecurity](https://www.postgresql.org/docs/18/ddl-rowsecurity.html)
- [www.postgresql.org — ddl schemas](https://www.postgresql.org/docs/18/ddl-schemas.html)
- [github.com — IdentityUserContext.cs](https://github.com/dotnet/aspnetcore/blob/v11.0.0/src/Identity/EntityFrameworkCore/src/IdentityUserContext.cs)
- [learn.microsoft.com — customize identity model](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/customize-identity-model?view=aspnetcore-11.0)
- [www.postgresql.org — functions uuid](https://www.postgresql.org/docs/18/functions-uuid.html)
- [www.npgsql.org — generated properties](https://www.npgsql.org/efcore/modeling/generated-properties.html)
- [www.postgresql.org — indexes multicolumn](https://www.postgresql.org/docs/18/indexes-multicolumn.html)
- [www.postgresql.org — indexes partial](https://www.postgresql.org/docs/18/indexes-partial.html)
- [www.postgresql.org — ddl constraints](https://www.postgresql.org/docs/18/ddl-constraints.html)
- [www.postgresql.org — sql createtrigger](https://www.postgresql.org/docs/18/sql-createtrigger.html)
- [www.npgsql.org — json](https://www.npgsql.org/efcore/mapping/json.html)
- [www.npgsql.org — concurrency](https://www.npgsql.org/efcore/modeling/concurrency.html)
- [www.npgsql.org — datetime](https://www.npgsql.org/doc/types/datetime.html)
- [www.postgresql.org — transaction iso](https://www.postgresql.org/docs/18/transaction-iso.html)
- [learn.microsoft.com — transactions](https://learn.microsoft.com/en-us/ef/core/saving/transactions)
- [learn.microsoft.com — applying](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/applying)
- [learn.microsoft.com — history table](https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/history-table)
- [www.postgresql.org — sql createindex](https://www.postgresql.org/docs/18/sql-createindex.html)
- [www.postgresql.org — sql altertable](https://www.postgresql.org/docs/18/sql-altertable.html)
- [www.postgresql.org — continuous archiving](https://www.postgresql.org/docs/18/continuous-archiving.html)
- [www.postgresql.org — backup dump](https://www.postgresql.org/docs/18/backup-dump.html)
