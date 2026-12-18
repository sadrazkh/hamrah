# Transport architecture alternatives

**Status** — Decision record for D-038–D-040. First-party clients only.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Selection

Use REST for mutations, bulk exchange, binary upload and administrative transport. Use registered GraphQL reads for variable Today and review projections. A single REST surface reduces tooling but tends to proliferate per-view endpoints. An all-GraphQL surface does not remove idempotency, upload, pagination or offline recovery requirements. A separate backend per channel risks rule divergence. Keep one authorization and workflow boundary.

## Invalidation alternatives

Polling is simple but consumes radio time and serves stale views. Long polling keeps connections occupied. SSE is a viable one-way channel with reconnection concerns on embedded clients. Raw WebSocket requires framing, fallback and authorization lifecycle management. GraphQL subscriptions add another stateful protocol. Use SignalR for small invalidation hints while active. Refresh from the durable cursor on resume even if no hint was seen. Disconnect on permission changes.

## Payload and compatibility choices

- Prefer typed operation results and standard request-level problem details over a universal success envelope. Per-command results permit partial success across independent requests. An explicit group is indivisible.
- Choose stable keyset pagination for mutable lists and epoch-qualified cursors for replication. Offset pages can shift under concurrent writes. Pin multi-page snapshots.
- Return stable error codes, field paths and safe parameters. Clients translate for Persian and English, with a generic safe fallback for unknown codes. Server text is not a branching key.
- Version major REST changes by path, evolve GraphQL fields additively and identify registered operations explicitly. Use capability negotiation for supported commands and minimum versions. Maintain six months of overlap after replacement availability.
- Prefer intent-bearing commands with explicit target versions over whole-object replacement and last-writer-wins. Preserve incompatible queued operations rather than silently coercing amounts or dates.
- Keep audio processing asynchronous and separate from user approval. Do not encode large recordings inside sync commands or live messages. Reject unauthorized channel or disclosure scope before processing.

## Related artifacts

- [19-api-contracts.md](19-api-contracts.md)
- [16-backend-design.md](16-backend-design.md)
- [08-sync.md](08-sync.md)
- [25-security-options.md](25-security-options.md)
- [26-security-design.md](26-security-design.md)
- [20-openapi.json](20-openapi.json)

## Technical references

- [learn.microsoft.com — grpcweb](https://learn.microsoft.com/en-us/aspnet/core/grpc/grpcweb?view=aspnetcore-11.0)
- [graphql.org — queries](https://graphql.org/learn/queries/)
- [developer.mozilla.org — Using server sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [developer.mozilla.org — WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)
- [learn.microsoft.com — introduction](https://learn.microsoft.com/en-us/aspnet/core/signalr/introduction?view=aspnetcore-11.0)
- [learn.microsoft.com — supported platforms](https://learn.microsoft.com/en-us/aspnet/core/signalr/supported-platforms?view=aspnetcore-11.0)
- [learn.microsoft.com — javascript client](https://learn.microsoft.com/en-us/aspnet/core/signalr/javascript-client?view=aspnetcore-11.0)
- [www.rfc-editor.org — rfc9457](https://www.rfc-editor.org/rfc/rfc9457.html)
- [graphql.org — response](https://graphql.org/learn/response/)
- [www.rfc-editor.org — rfc9745](https://www.rfc-editor.org/rfc/rfc9745)
- [www.rfc-editor.org — rfc8594](https://www.rfc-editor.org/rfc/rfc8594)
- [developer.android.com — offline first](https://developer.android.com/topic/architecture/data-layer/offline-first)
- [core.telegram.org — webapps](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
- [core.telegram.org — api](https://core.telegram.org/bots/api#update)
- [openapi-generator.tech — kotlin](https://openapi-generator.tech/docs/generators/kotlin/)
- [www.apollographql.com — kotlin](https://www.apollographql.com/docs/kotlin/)
- [openapi-ts.dev — introduction](https://openapi-ts.dev/introduction)
- [the-guild.dev — preset client](https://the-guild.dev/graphql/codegen/plugins/presets/preset-client)
- [openapi-generator.tech — typescript fetch](https://openapi-generator.tech/docs/generators/typescript-fetch/)
