# R1 · Reversible cloud account suspension

Status · Experimental server support only. This is the first part of S08. New suspension requests are disabled by default. Keep the feature off outside isolated tests pending client recovery UX, independent restoration safeguards and an erasure review. No irreversible purge, deletion worker, email delivery, Telegram adapter or user interface is included.

## Contract and ownership

[Access](../server/src/Modules/Hamrah.Access/Features/Closure/Suspension.cs) owns the transaction. [HTTP routes](../server/src/Hamrah.Host/Controllers/SuspensionController.cs) use the accounts rate limit and HTTPS. See [OpenAPI](20-openapi.json), [access policy](27-access-policy.json), [security decisions](26-security-design.md) and [owner decisions](01-product.md). The pre-saved recovery code is an experimental proposal to support username accounts without a mailbox.

1. Generate 32 fresh random bytes using the client platform's cryptographic random generator. Encode as unpadded base64url (43 characters). Show the owner how to save this code outside the session and verify possession before enabling the action. Never derive it from a password, reuse a previous code or include it in telemetry, logs, URLs, background queues or backups. The server validates its syntax and cannot verify that it was saved.
2. With the test host setting `Experimental__AccountSuspension=true`, send `POST /v1/auth/close` with the active Android bearer or the browser session plus CSRF header. Body fields are `password`, `confirm` equal to true and `code`. The current password must pass the same lockout checks as login. A valid request with the switch off receives 404.
3. On 202 stop all connected activity. A lost response is ambiguous. Preserve the recovery code and local guest data. Never replay a closure automatically. Verify the current session independently. If it has ended, allow the owner to try cancellation before a fresh login.
4. To cancel, send `POST /v1/auth/cancel-closure` with exactly one of `username` or `email`, plus `password` and the saved `code`. No session is needed. The endpoint remains available for a pending suspension if the operator stops new requests. A 204 response grants no session. Sign in again. Invalid input returns 400. Wrong proofs, stale codes and expired windows return 401. Explicitly verified email owners and username-only owners retain their separate eligibility checks.

## Invariants and rollback

- Lock the principal before sessions, verify the credential, set state to `closing`, record the suspension time in `closed_at`, rotate the security stamp, store only a principal- and stamp-bound challenge digest and revoke all sessions atomically. Refresh grants depend on active sessions. A suspended principal cannot log in, refresh, reset by email, access a workspace or receive new sessions.
- Require the time to be strictly before both the suspension timestamp plus 30 days and the challenge expiry. Cancel exactly once under the principal lock. Set state to `active`, clear the timestamp and rotate the stamp again. Keep previous sessions revoked. Background work must reauthorize. Offline replicas cannot detect a server change until reconnection.
- Existing account, challenge and session columns suffice. There is no schema migration. No personal data is purged. After the deadline the account stays inaccessible. Losing the password or recovery code has no automatic fallback in this experiment. Prioritize a recovery path and explicit client warnings before enabling real accounts.
- To roll back, disable new requests and keep the cancellation route available throughout all outstanding windows. A downgrade without that route can strand suspended users. Restoring an older database could undo a suspension. Do not reopen restored data until independent revocation and erasure reconciliation is available.

## Acceptance

[Integration tests](../server/tests/Hamrah.Integration.Tests/Retention/SuspensionTests.cs) cover disabled registration of a closure, missing antiforgery proof, wrong password, revocation across both transports, racing cancellations, one-use codes, the 30-day cutoff, retained workspace identity and username-only recovery without mail. Verify with a disposable PostgreSQL 18 database using the [repository test instructions](../AGENTS.md). Device recovery, actual purge and restore drills remain open.
