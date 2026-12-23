# Identity, authorization and data protection

**Status** — Target controls. See [connected delivery](42-connected.md) for implemented email and session controls. [Guest transfer](48-guest-import.md) has a server implementation with explicit approval.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Identity lifecycle

Keep the guest root local. An authenticated user owns one internal Guid with verified login methods. Never match accounts by equal display name or email alone. Authenticate before adding credentials, linking identities, changing recovery settings, requesting deletion or exporting sensitive content. Require another viable method before removing the last credential. Offer a second method after onboarding and first sync.

Use Identity password hashing, verified email and rate-limited, non-enumerating recovery responses. Verify passkey challenge, origin, relying party and user binding. Store public credential material only. Validate optional provider assertions for issuer, audience, freshness, nonce and subject. Use one-time purpose-bound challenges. Do not expose framework stores directly as HTTP commands.

## Guest transition

Authenticate the destination, confirm its owner and show counts, duplicate candidates, conflicting versions and private content scope. Choices include remaining separate, transfer and explicit merge. A preview has a digest, expiry and source mapping. Require fresh review if either side changes. A resumable import reuses the same session and stable IDs. Do not erase the local source on sign-in, failure or a lost response.

## Sessions and authorization

| Surface | Required behavior |
|---|---|
| Android | Store refresh material behind platform protection. Rotate grants atomically, detect reuse and invalidate compromised session families. Keep access credentials short-lived. |
| Web | Prefer same-origin `__Host-Hamrah` cookies with Secure, HttpOnly and appropriate SameSite, path and origin controls. Verify `X-CSRF-Token` for cookie-based mutations. Do not persist bearer credentials in browser storage. |
| Mini App | Validate Telegram launch data and freshness on the server. Issue a short session. Ignore unverified client-supplied identity. |
| Bot | Authenticate webhook source and update ID, verify private participant and linkage, bind actions to target, version and user. Buttons expire after use or revision. |
| SignalR | Authorize subscription from current membership. Recheck token expiry, disconnect revoked sessions and suppress personal content in hints. |

Approved configurable defaults are 10 minutes for Android access, 30 days of refresh inactivity and a 90-day absolute session cap, 30 minutes idle and 12 hours absolute on web. Mini App expiry and recent-proof windows remain provisional. Expiry preserves local data. See [C01](42-connected.md).

### Repeating a lost rotation

A grant works once and any reuse normally revokes the session family. That rule alone punishes an owner whose reply was lost: the server has consumed the grant, and an honest repeat looks like theft. An Android client may therefore send a random `X-Rotation-Id` that it stored before the first attempt. The same grant with the same ID repeats that one rotation when all of these hold:

- The session, account, device and security stamp still pass every ordinary check under the account and session locks.
- No later rotation has happened.
- The access token from the previous answer has never been accepted. Its first use proves delivery and closes the retry.
- `Sessions__RetryHours` has not elapsed since the first answer. The default is 24 and the maximum 168. Repeats do not extend it. Zero restores strict single use. Outages often last hours, so a window of seconds would not help.

Each repeat issues a fresh pair, retires the undelivered grant and replaces its access token. One pair is live at any time. `access.auth_session` stores `retry_until` and `retry_digest`, a SHA-256 digest of the grant, the ID and the current access digest. No token or ID is stored in plain text. Binding the current access digest also invalidates a retry left behind by an older host.

| Holder of the old grant | Result |
|---|---|
| Has the grant without its ID, uses another ID, or acts from another installation | Family revoked, as before. |
| Captured the complete request, replays it after the owner's client used its new pair | Family revoked, as before. |
| Captured the complete request, replays it before the owner's client receives an answer | Obtains a pair. The owner's next repeat either retires that pair or, if it was used, revokes the family. Presenting the retired grant also revokes the family. |

The last row is the only added exposure. It needs both secrets from inside TLS or the sealed file, where the live pair is equally exposed, and it stays detectable once both parties act. A repeat that the network delivers after the new pair was used is indistinguishable from theft and revokes the family. That rare case requires sign-in again.

Concurrent repeats serialize on the existing locks. Clients that send no ID keep strict single use. The runtime role needs its existing SELECT and UPDATE on `access.auth_session` and `access.refresh_grant`. If the deployment grants columns individually, add `retry_digest` and `retry_until`. For rollback keep the additive columns. An older host ignores them and revokes on any reuse. See [server tests](../server/tests/Hamrah.Integration.Tests/AccountTests.cs) and [client behavior](51-android-connected.md#renewal-on-an-unstable-connection).

Check account state, session expiry, device ownership, security stamp, active workspace membership, target ownership, field access and entitlement for every relevant operation. Recheck sensitive writes under transaction locks. Bound registered GraphQL reads and prevent unauthorized fields, references and aggregates. Protect per-account caches and pending work during switching. Enforce [the policy matrix](27-access-policy.json) at transport and workflow boundaries.

## Linking and recovery

Prove both Telegram and existing account ownership using a short-lived single-use nonce with explicit destination. Reject occupied identities. A Telegram-only account must be able to add another method. Show spending and plans in private chat, journal only upon explicit request. Check the link again immediately before sending. Disconnecting cannot recall existing Telegram messages.

Offer optional biometric or device PIN lock at startup. When locked, postpone work requiring a protected key rather than falling back to plain data. Store one-use recovery code digests, display plaintext only on issuance and retire prior sets. Recovery rotates relevant sessions and informs the owner. Future manual cases require an audit ID, isolated evidence with bounded retention, reviewer identity, reason and a second decision. Support cannot reconstruct a user-held backup password.

The server implements signed-in password change and one recovery code per username account under AC-101 and AC-108. See the [contract, limits and decisions](69-username.md#password-change-and-recovery-code).

## Storage, consent and deletion

Use encrypted transport, protected disks, encrypted backups and least-privilege roles. Keep application key rings outside source control, persist them across replicas, test rotation and retain necessary old decryption keys securely. Keep export keys separate from device unlock and cloud session credentials. Verify backup authentication, format and compatibility before restoring to staging. Never overwrite the active space on a partial import.

Cloud sync includes notes and journals. Separate consent records for sync, cloud speech, external text, local SMS and backup destinations. Validate provider availability and retention before forwarding minimal authorized fields. Exclude credentials, recordings, transcripts, bank messages and sensitive financial payloads from logs. Ignore OTPs. Do not back up temporary audio. Delete all first-party copies on completion, cancellation or terminal failure. Expire unfinished work one hour after first receipt even across retries. Telegram and provider copies follow separate policies.

Suspend access and deliveries immediately after a verified closure request. Permit cancellation for 30 days and purge active records afterward. Reconcile revocations and erasures before reopening a restored server.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-095 | Start offline without an account. No login gate. |
| AC-096 | No passkey provider. Offer supported alternatives and preserve guest state. |
| AC-097 | Two sign-in methods share email. Require proof on both sides before linking. |
| AC-098 | Guest journal meets a Telegram account with history. Preview and keep separate until explicit approval. |
| AC-099 | Revoke one installation. Deny its future requests, refresh and live connection without erasing others. |
| AC-100 | Log out offline with pending work. Seal the queue for its original owner. |
| AC-101 | Changing credentials requires recent verification. Preserve at least one usable recovery route. |
| AC-102 | Reject incomplete, expired or already occupied Telegram links. |
| AC-103 | Private Today shows allowed spending and plans. Journal requires a specific request. |
| AC-104 | Unlink with a pending message. Stop delivery at the final permission check. |
| AC-105 | Wrong password, damaged archive or unsupported backup leaves current data intact. |
| AC-106 | Unavailable destination or locked device. Report deferred backup without a plaintext fallback. |
| AC-107 | Restore an old pending purchase. Reconcile it before replay. |
| AC-108 | Consume a recovery code once. Replacing a set invalidates unused predecessors. |
| AC-109 | Finish or cancel at minute three. Delete server audio immediately. |
| AC-110 | Retry after worker death at minute 59. Remove every temporary copy by minute 60. |
| AC-111 | Sync on, external AI off. No third-party disclosure. |
| AC-112 | Filter banking SMS locally, ignore OTP and require review for the actual debit. |
| AC-113 | Registered reads still deny unauthorized records and fields. |
| AC-114 | Reject a state-changing cookie request lacking anti-forgery proof. |
| AC-115 | On reassignment or expiry stop the active session and connection. |
| AC-116 | Incompatible update retains prior queued operations for recovery. |
| AC-117 | Test restoring encrypted backups across key rotation, including revocations and deletion decisions. |
| AC-118 | Measure encrypted storage and backup on a constrained device without weakening protection. |

## Related artifacts

- [25-security-options.md](25-security-options.md)
- [28-privacy.html](28-privacy.html)
- [20-openapi.json](20-openapi.json)
- [30-physical-design.md](30-physical-design.md)
- [10-customer.html](10-customer.html#faq)

## Technical references

- [www.rfc-editor.org — rfc8252](https://www.rfc-editor.org/rfc/rfc8252.html)
- [www.rfc-editor.org — rfc9700](https://www.rfc-editor.org/rfc/rfc9700.html)
- [core.telegram.org — api](https://core.telegram.org/bots/api#setwebhook)
- [core.telegram.org — webapps](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
- [developer.android.com — documents files](https://developer.android.com/training/data-storage/shared/documents-files)
- [developer.android.com — autobackup](https://developer.android.com/identity/data/autobackup)
- [learn.microsoft.com — authn and authz](https://learn.microsoft.com/en-us/aspnet/core/signalr/authn-and-authz?view=aspnetcore-11.0)
- [learn.microsoft.com — security](https://learn.microsoft.com/en-us/aspnet/core/signalr/security?view=aspnetcore-11.0)
