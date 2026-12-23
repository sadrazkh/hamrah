# Username-first registration and sign-in

Status · Temporary first-party default for web and Android. Supersedes email enrollment for this release. [Password change and recovery codes](#password-change-and-recovery-code) are implemented on the server, [web](50-web-connected.md#password-recovery-code-and-devices) and [Android](51-android-connected.md#password-recovery-code-and-devices). D-005, D-041, D-042 and D-044 still govern optional connectivity and longer-term sign-in methods. No change to session lifetimes, database schema, guest data, or the sync protocol.

## Contract

1. POST `/v1/auth/register` with username and password. Accept 3–32 ASCII letters, digits or underscores and 15–128 password characters. Validate on the server. Identity normalizes the username without regard to case. Serialize concurrent attempts for the same normalized name. A duplicate returns 409 with `username.unavailable`. This intentionally discloses availability. Do not return an owner ID or account details.
2. One transaction creates the owner, personal workspace, membership and sync head. Email remains null and unconfirmed. A 204 response issues no session. If the reply is lost, attempt sign-in with the original credentials before registering again.
3. POST `/v1/auth/login` with exactly one identifier, either username or an existing verified email, plus password and channel. Use the existing web anti-forgery flow or the Android token flow. A generated internal username cannot authenticate an email principal. Preserve failed-login limits and session revocation. Verify username-only eligibility when reading or refreshing a session.
4. Sign-in never approves import. Do not persist passwords or log credentials. A username alone cannot recover a lost password. An owner who saved a [recovery code](#password-change-and-recovery-code) can set a new one. Without that code the account stays lost, so warn before registration and offer a code after the first sign-in. Do not send invented addresses or simulate email verification. Email enrollment and recovery endpoints remain for compatible older clients. Treat any later address attachment as a separate verified workflow.

## Password change and recovery code

[Contracts](../server/src/Hamrah.Contracts/Recovery.cs), [workflow](../server/src/Modules/Hamrah.Access/Features/Recovery/Recovery.cs), [routes](../server/src/Hamrah.Host/Controllers/RecoveryController.cs), [tests](../server/tests/Hamrah.Integration.Tests/RecoveryTests.cs). This code differs from the client-generated [closure cancellation code](70-suspension.md) and neither can replace the other. The following choices were made during implementation, not by the owner.

| Operation | Access | Request | Success |
|---|---|---|---|
| POST `/v1/auth/password` | Session, plus CSRF on web | `{"currentPassword","newPassword"}` | 204 |
| GET `/v1/auth/recovery-code` | Session | none | `{"supported":true,"createdAt":null}` or an instant |
| POST `/v1/auth/recovery-code` | Session, plus CSRF on web | `{"password"}` | `{"code","createdAt"}` |
| POST `/v1/auth/recover` | None | `{"username","code","newPassword"}` | 204, no session |

| Failure | Response | Client meaning |
|---|---|---|
| Wrong current password | 422 `password.incorrect` | Counts toward the sign-in lockout of five. The session is still valid. |
| Current password while locked | 429 `password.locked` | Wait up to 15 minutes. A correct password gets the same answer. |
| New password equals the current one, wrong length, malformed code | 400 `input.invalid` | Correct the input. No attempt is counted. |
| Code requested by a verified-email account | 409 `recovery.unsupported` | Use email recovery. `supported` is false for this account. |
| Unknown username, no code, wrong code, used code, or an account in closure | 401 `access.denied` | One message for all of these. |
| More than 10 recovery attempts for a username in 15 minutes, or the shared address limit | 429 `access.rate_limited` | Wait. Sign-in still works. |

1. **Status codes.** Signed-in operations never use 401 or 403 for a wrong password. Released clients treat both as a lost session. Android would repeat the request, spend a second attempt and then erase the session.
2. **Password change.** Applies to username and verified-email accounts. It rotates the security stamp, ends every other session with its refresh grants and any [unanswered rotation](26-security-design.md#repeating-a-lost-rotation), and moves the current session to the new stamp. The current cookie or token pair continues unchanged.
3. **Code.** 28 random symbols from `23456789ABCDEFGHJKMNPQRSTVWXYZ`, about 137 bits, in seven groups of four. Case, spaces, dashes, Persian and Arabic digits and invisible direction marks do not matter on entry. The server returns the code once and keeps a SHA-256 digest bound to the account. A new code replaces the previous one. It does not expire, because an owner would discover an expired paper code only when it is needed.
4. **A password change keeps the code.** Silently cancelling a saved code would recreate the loss this feature prevents. The cost: a person who knew the old password could have created a code. After a change, the client must show when the code was created and offer to replace it.
5. **Recovery.** One transaction counts the attempt, locks the account, consumes the code, sets the password, clears the lockout, rotates the stamp and ends all sessions. Of two simultaneous uses one succeeds. The [closure rules](closure.md) match email recovery: only an active account qualifies, evidence is checked and a revocation is recorded. A right code that is refused for closure stays usable after cancellation.
6. **Guessing.** Attempts are counted per typed username whether or not it exists, with the same statements for each failure. They never touch the sign-in lockout. Someone who knows a username can still keep its recovery busy while they continue. The address limit slows this and it ends within 15 minutes after they stop.
7. **Lost replies.** After an unanswered change or recovery, try the new password before repeating. After an unanswered code request, create another code.
8. **Telegram.** Mini App sessions end with the stamp. An existing Telegram link remains, as in email recovery. Offer to review it after recovery.

### Client rules

1. Signed-in actions report 422 and 429 in place and keep the session, replica and queued edits. A 401 from `recover` is a refused code and clears nothing.
2. Offer a code after sign-up and once after each sign-in while `supported` is true and `createdAt` is null. The offer never blocks the account. After a password change show whether a code exists and offer to replace it.
3. Show a new code once, left to right and selectable. Require confirmation that it was saved. Never store it, log it or copy it without a tap. Android shows and accepts passwords and codes for these actions only in secure windows.
4. After recovery return to sign-in with the username filled. Recovery never signs in.
5. Hide password change, codes and recovery when their routes answer 404.

### Signed-in devices

`GET /v1/auth/devices` lists live sessions, and `POST /v1/auth/revoke` with a `deviceId` ends one. Each entry has an optional `lastUsedAt`, derived from deadlines that already move with use. A browser moves its idle deadline on every request. Android moves its access deadline on renewal, so real use can be up to one access window later. The calling session reports the current time. Nothing new is stored. An older server omits the field, and clients then show `createdAt` as the sign-in time. A device signed out this way loses its session and cloud copy at its next connection. On Android, queued edits stay sealed until the same owner signs in there again.

### Storage and rollback

No migration. `access.auth_challenge` holds one `recovery-code` row per owner with a digest and a far expiry. The creation time comes from its version 7 identifier. `recovery-attempt` rows hold a digest of the name, period and slot, no account, and expire within 15 minutes. Account erasure already removes the code by owner. The previous server version ignores both purposes and sweeps expired rows, so either version can run against the same database. After a rollback, codes remain stored but the routes return 404. Restoring an older backup also restores the password and code of that time.

The runtime role needs SELECT, INSERT and DELETE on `access.auth_challenge`, UPDATE for row locks, and its existing SELECT and UPDATE on `access.app_user`, `access.auth_session` and `access.refresh_grant`.

Passwords and codes appear only in request bodies and the single creation response, which is `no-store`. They are absent from errors, sync data, closure evidence and logs. The host also suppresses the framework trace that prints action arguments.

## Acceptance and rollout

See [OpenAPI](20-openapi.json), [policy](27-access-policy.json), [server tests](../server/tests/Hamrah.Integration.Tests/UsernameTests.cs) and [connected acceptance](53-live.md). Check mixed-case lookup, concurrent registration, rejected mixed identifiers, Android refresh, cookie protection and legacy login. The web and Android test accounts must complete the cross-client sequence without mailbox access.

Deploy server first. Keep username-aware server and client access available for existing username-only owners during rollback. No SMTP settings are required for new accounts. Retain the previous email provider settings if legacy recovery is needed. There is no automatic account linking or reset via an unverified identifier. A client that receives 404 from the recovery routes is connected to an older server and must hide them.
