# Optional change hints (I2.1)

The host registers this hub only when `Hints__Enabled=true` at startup. The default is off. Check `GET /v1/capabilities` for `liveEnabled`. Use a direct SignalR JSON WebSocket with negotiation skipped at `wss://<host>/hubs/v1/changes?workspaceId=<uuid>`. One connection observes one authorized workspace. Browser clients use the existing secure cookie and matching HTTPS Origin. Android clients use the bearer header. Preserve the public Host, Origin and trusted forwarded scheme through the reverse proxy. Query credentials and extra parameters are rejected. There are no callable client commands on this hub.

The upgrade establishes a baseline under the normal session, device and membership checks. Pull on connection and reconnect to cover an update before that baseline. Every two seconds a fresh server scope rechecks access and samples the committed stream head. A passive transaction rolls back without flushing session idle extensions or stream maintenance. It releases database locks before transport. Multiple changes between samples yield one latest revision, encoded as a decimal string. Epoch changes also trigger a hint. Failed checks, revoked access, a different membership or a changed device close the connection. A hint already dispatched can arrive after a local account switch. Discard events from prior connection generations.

The check consumes one database observation per active socket per interval. Measure database load and proxy behavior before operational rollout. Slow or disconnected clients can miss hints. Existing pulls, cursor recovery, receipts and acknowledgments remain authoritative. Client subscription wiring is tracked in I2.2. To roll back, disable the setting and restart the host. There is no migration.

## Verification

Run the [WebSocket integration tests](../server/tests/Hamrah.Integration.Tests/WorkspaceHintsTests.cs) against a disposable PostgreSQL 18 database named `hamrah_test` using the repository test setup. From `server` run `dotnet test Hamrah.slnx`. From the root run `python tools/specs/check.py` and `python -m unittest discover -s tools/conformance -v`.

The tests use synthetic users and loopback Kestrel with a simulated trusted TLS proxy. They exercise an inaccessible workspace, cancelled transaction, two committed revisions, exact event fields, device revocation, rejected reconnect, disabled mode, cookie origin checks, unchanged idle deadline, reconnect and workspace archival. This exercise covers the server. Check real TLS termination, long-lived upgrades and connection capacity on staging before enabling subscriptions.

## Web account subscription

The mounted account dialog opens one same-origin HTTPS subscription when the server advertises `liveEnabled`. Closing the dialog, going offline, hiding the page or changing sessions discards the old socket. The callback also verifies the active workspace and session at delivery time, including the interval before React disposes the previous effect. The client sends the SignalR handshake and heartbeats only. It validates each workspace hint, then schedules the existing foreground refresh for a newer revision or a changed epoch. The first connection and every reconnection also request a refresh. Hints never acknowledge or apply a revision. The existing pull path honors its idle, transfer, account lock and retry checks. Manual and foreground refresh still work with the hub disabled.

The transport test covers the handshake, invalid workspace and late callbacks after disposal. The web unit suite, production build and all 37 Chrome scenarios passed. Android subscription wiring and the connected Linux rehearsal remain open under I2.2.
