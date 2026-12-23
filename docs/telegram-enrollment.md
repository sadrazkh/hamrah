# T1.1 · Private Telegram enrollment and recovery

Owner-approved recovery and collision policy under D-043 and AC-102. [Existing account pairing](92-telegram.md) stays separate. Independent enrollment is an operator option that is off by default in every environment. The [synthetic traces](../tests/fixtures/cloud/telegram-enrollment.json) exercise the policy in a [pure model](../tools/conformance/test_telegram_enrollment.py). They do not prove live Telegram ownership.

## State and authority

Access alone resolves a validated numeric Telegram sender, scoped to the configured bot, to at most one Identity owner. Require the authenticated webhook, fresh private human sender matching the chat and an unused update. Exclude groups, business messages, forwarded starts and unverified launch data. Display names, phone numbers and usernames are presentation only. Never expose account existence through search or collision errors.

| State | Action and guard | Result |
|---|---|---|
| Unbound | Explicit private start | Offer separate creation or existing-account pairing. Explain cloud storage, optional second method and risk of Telegram loss. No account or consent yet. |
| Offered | Decline or timeout | Discard offer. A new start is required. |
| Offered | Explicit acceptance with fresh single-use offer bound to subject, bot, purpose and terms revision | Create one Identity owner, one personal workspace and owner membership. Bind the subject and attach entitlement ownership to that same principal. Enter sole. |
| Offered | Existing-account choice | Use current web pairing with both proofs and explicit destination. Reject occupied subject or destination. Enter linked without creating an account. |
| Sole or linked | Returning validated sender | Resume the same principal and workspace. Do not copy data or issue a browser or device session. Require independent consent for reports, drafts and reminders. |
| Sole | Fresh Telegram proof and a newly verified independent sign-in method bound to this owner on Hamrah | Enter linked. Pending methods, chat codes, a local device lock and active sessions do not count as recovery. |
| Sole | Disconnect, including loss of Telegram without another method | Reject disconnect. If unable to authenticate, withhold access. No takeover by support, a similar handle or a fresh account. |
| Linked | Disconnect with independent recent authentication for the same owner | Recheck a usable remaining method under lock. Remove binding, outstanding offers, Telegram grants, sessions, pending actions and delivery consent. Preserve the owner, workspace, other methods and entitlement. |
| Linked | Telegram lost, independent login verified | Recover through Hamrah, revoke old channel access as above, rotate affected sessions and notify through verified channels. Require new pairing to reconnect. |
| Suspended | Any start, acceptance, recovery, unlink, read or delivery | Deny. Reserve the binding, invalidate pending proofs and stop deliveries. Only the separate account lifecycle can lift suspension. |

## Existing account discovered later

Offer “Keep separate” by default. Opening another account requires its own login, with no transfer of history, credentials, subscription or consent. Proving both owners does not authorize reassignment of an occupied subject. To switch, first establish and verify a surviving method on the Telegram-created owner. Disconnect there explicitly. Then use a new pairing challenge initiated from the intended account and check the exact destination and private subject again. Never merge workspaces. Reject a destination already paired elsewhere. Preserve both roots even when the owner abandons the switch.

## Transactions and failure

Use short-lived single-use offers, no longer than the current five-minute pairing window. Keep only a digest. Access coordinates one shared PostgreSQL transaction across participating contexts. Serialize claims on the bot and numeric subject, lock affected principals in stable order, recheck status, unique bindings, challenges, terms and remaining credentials, then commit all changes or roll back. Duplicate accepted updates cannot perform writes or resend private content. A fresh start after a lost response resumes the committed owner. Racing removals must leave an independent usable method. Recheck authorization before every read and send. Never collect Hamrah passwords, recovery codes or passkeys in chat. Log only non-sensitive outcomes.

Run python -m unittest discover -s tools/conformance -v from the repository root. Roll back this document, traces and model together. No migration or operator action is required.

## T1.2 · Implementation behind operator flags

Apply Access migration `20261222134931_TelegramEnrollment` after ClosureWork. This adds an origin marker, bot binding and a subject reservation with a unique optional owner. A single configured bot is supported. A different bot cannot take an existing subject. Legacy links lacking a verified bot ID require explicit pairing to enable independent resume.

Enrollment needs the working webhook (`Telegram:Enabled`, `Telegram:Username`, `Telegram:WebhookSecret`), `Telegram:EnrollmentEnabled` and a positive `Telegram:BotId`. All are off or empty by default, and any one of them alone opens nothing. Require the webhook secret, matching sender and private chat, positive message and update IDs and a fresh timestamp. Reject forwarded, business and bot messages. If a bot token is present its prefix must match. Never put tokens, launch data, passwords, user identifiers or offer text in logs or source control. Set the flag in production only after the [operator review](#before-an-operator-enables-it).

- A plain `/start` displays the bilingual cloud and recovery notice. A pending offer is valid for five minutes. Decline or timeout creates no owner. The next eligible interaction removes a stale unbound row after the extra five-minute replay window. If the person never returns, the [sweeper](../server/src/Hamrah.Host/TelegramSweeper.cs) removes the row ten minutes after the offer expired, at the latest about sixteen minutes after the last message. It runs in every deployment, with or without the flag, and never touches a row that has an owner.
- Explicit acceptance serializes claims on the numeric subject. The terms revision, bot, subject and random offer are bound in a digest. A retry of the same accepted update with the same proof returns the same principal and workspace internally and sends no extra message. The Identity principal is the entitlement owner. No web session, device, transfer, reminder, report or draft consent is issued. A fresh delivery scope checks authorization after the commit.
- Loss of Telegram without a previously verified independent method requires recovery of the original Telegram identity. A similar handle, a device lock and support overrides are insufficient. Keep the two accounts separate. To change destinations, prove a remaining login on the old owner, explicitly disconnect, then complete a fresh two-sided pairing on the new destination. Never move a workspace, history, subscription or consent.
- Suspension retains a subject reservation without delivery credentials. Cancellation never reactivates a channel. Reconnect explicitly as the same owner. The isolated erasure workflow removes the reservation before deleting the owner.

### Independent credential enrollment

The [OpenAPI operation](20-openapi.json) `POST /v1/telegram/mini/add-login` is a companion to the signed launch flow. It requires `Telegram:EnrollmentEnabled`, the Mini flag, a matching `Telegram:BotId` and `Telegram:BotToken`, an independently verified fresh launch signed by the configured bot with `start_param=hamrah_add_login`, explicit confirmation and a new valid username and password. Never send the password to the chat. The ordinary read-only Mini token, unrelated launch, cookie, expired launch or already password-enabled account cannot authorize the change. The purpose-specific launch is excluded from session exchange. On success the old Mini session is revoked, the principal and workspace stay the same and HTTP 204 issues no login. Authenticate separately and prove the password again to disconnect. Client controls for this endpoint and real Telegram acceptance are deferred.

### Before an operator enables it

The environment check was removed because the one prerequisite that code could meet, timed removal of abandoned offers, is now met. Signature, freshness, replay, consent and ownership checks are unchanged. The remaining points are decisions or live evidence, so the flag stays off until the operator has settled them.

1. **Continuity for Telegram-only owners.** Someone who loses that Telegram account loses the Hamrah account, and support cannot restore it. No released client offers the add-login form yet, although the server accepts it. Decide whether to accept that before inviting real users.
2. **Limited use without a second login.** Enabling Today or drafts asks for a Hamrah password. A Telegram-only owner without one can use only the read-only Mini App, if that is enabled.
3. **Live acceptance.** T1.3 needs two test users on staging who enroll, recover and disconnect through the real webhook, a duplicate start, a blocked chat, a request after suspension and a check that logs hold no secrets. None of this has been run.

Switching the flag off later stops new enrollment and also stops existing Telegram-only owners from adding a login. Leave it on, or give them another way first.

### Verification and rollback

The [gate tests](../server/tests/Hamrah.Integration.Tests/TelegramGateTests.cs) start a Production host and check that every route refuses with the flags off, with each flag alone, with any one setting missing and with a foreign bot, forged signature or wrong purpose.

Run the [integration tests](../server/tests/Hamrah.Integration.Tests/TelegramEnrollmentTests.cs) and [independent login cases](../server/tests/Hamrah.Integration.Tests/TelegramLoginTests.cs) against disposable PostgreSQL 18 with the repository test procedure. Include the full suite to cover suspension, ordinary pairing, read-only Mini sessions and erasure. Disable standalone enrollment to roll back. Preserve Identity records, bindings, the existing independent login path and pending recovery obligations. Downgrade refuses dependent owners and reservations. Review continuity for sole owners before any live rollout.
