# Engineering delivery and review protocol

**Status** — The work graph records the original plan. Implementation milestones and pending evidence are tracked separately.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Repository structure

Hamrah is the technical name. A single repository keeps shared contracts, consumers and tests reviewable together. Separate client and server directories preserve ownership and independent releases. Per-client repositories would require coordinated schema publication and version pinning before each change. Keep secrets, signing material, local configuration, builds, device captures and operational data outside tracked paths. The original source is public with rights reserved.

## Work graph

Use [work items](37-work-items.json) as a dependency graph. Each item records its ID, owner, prerequisites, write boundaries, required reading, acceptance IDs, verification, rollback and milestone. The design-only status is historical. Check [the roadmap](../ROADMAP.md) and current evidence before assigning work.

| Order | Work | Gate |
|---|---|---|
| 1 | D01, D02 | Validate schemas, amounts, deterministic time, warning branches and duplicate suppression. |
| 2 | A01–A08 and W01–W08 in parallel | Boot, durable storage, local interpretation, finance, planning, confirmation, UI and failure tests. |
| 3 | Q01 | Compare persisted results across languages and clients. Device measurements are a tester handoff under D-064. |
| 4 | C01 and S01, then S02 and S03 | Complete authentication and import contracts, access controls, shared transaction, head and recovery protocol before activating connected channels. |
| 5 | S04–S06 then S07 | Enforce financial, scheduling and assistant invariants through the same command boundary and registered reads. |
| 6 | A09, W09, S08, O01 and Q02 | Reconcile offline queues, deletion and recovery in both directions. Verify recovery with synthetic data. |
| Follow-up | P01, P02, P03 | Split speech, consented SMS and Telegram work into independently reviewable tasks before delivery. |

## Handoff rules

Select one scoped change. Read prerequisite specs and tests. Write down the initial state, authorized actor, requested effect, forbidden effects and rollback before modifying code. Keep one owner for a shared contract. Coordinate changes to fixtures before consumers and avoid concurrent edits to the same files. Do not silently introduce a provider, switch currency or calendar, expand a permission or alter a financial example.

Verify positive and negative outcomes, two languages, exact money, stale versions, double activation, delayed responses, process interruption, low storage and migration of pending state as applicable. Read durable data independently of UI counters. PostgreSQL behavior requires real relational integration tests. CI artifacts must exclude personal data. Record commands and failures explicitly, then commit and push each completed section.

## Compatibility and release

Source, documentation, protocol, schema and product versions evolve separately. Component tags such as `android-v`, `web-v` and `server-v` are proposed conventions. Ship compatible readers first, then writers. Retain the previous supported protocol for at least six months after replacement availability. Review pending queues before removing old fields. Roll back application code without clearing local data or rewriting posted accounting history.

Use the SDK and package pins in each component and [root instructions](../AGENTS.md) for verified commands. Resolve stable passkey origin, production application ID and signing custody before deployment of those features. Recheck model terms and price before bundling or activating speech. Harbora deployment is an operator action.

## Reference examples from the design baseline

```text
hamrah/
  docs/
  android/
    app/src/main/kotlin/hamrah/
      composition/ ui/ assistant/ planning/ finance/ confirmation/ storage/ sync/
    app/src/main/res/
    app/src/test/kotlin/hamrah/
    app/src/androidTest/
  web/
    src/
      composition/ ui/ assistant/ planning/ finance/ confirmation/ storage/ sync/
      i18n/ telegram/
    tests/
    e2e/
  server/
    Hamrah.slnx
    src/
      Hamrah.Host/ Hamrah.Contracts/ Hamrah.Workflows/ Hamrah.Persistence/
      Modules/
        Hamrah.Access/ Hamrah.Finance/ Hamrah.Planning/
        Hamrah.Assistant/ Hamrah.Sync/ Hamrah.Delivery/
    tests/
      Hamrah.Domain.Tests/ Hamrah.Architecture.Tests/
      Hamrah.Contracts.Tests/ Hamrah.Integration.Tests/
  tools/conformance/
  tests/fixtures/
  tests/system/
  reports/
  ops/
  .github/workflows/
```

## Related artifacts

- [34-first-flow.md](34-first-flow.md)
- [38-work.html](38-work.html)
- [40-local.md](40-local.md)
- [16-backend-design.md](16-backend-design.md)
- [32-physical-path.json](32-physical-path.json)
- [39-confirmation-cases.json](39-confirmation-cases.json)
- [06-architecture.md](06-architecture.md)
