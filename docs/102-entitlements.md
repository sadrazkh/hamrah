# B3.1 · Account entitlements

Status — executable design only. Billing owns grants and metering. Access owns authenticated identities and channel bindings. Decisions D-014 and D-030 in [product](01-product.md) apply alongside [authorization](26-security-design.md), [pairing](92-telegram.md) and [subscription tables](12-dictionary.md). No paid feature, ad channel, provider, API or migration is enabled here.

## Paid server operations

Resolve the current authenticated account from the session or verified private Telegram binding. Require current membership and action-specific permission before evaluating a grant. Pairing never implies consent to transmit content. For a Mini App require verified launch data and a current binding. Never accept device ID, workspace ID, client flag, message handle, username or purchase screenshot as proof. Unlink invalidates pending Telegram actions and Mini App sessions for that binding. Re-linking another account cannot inherit its predecessor's grant.

Use the server clock in UTC and one effective base subscription per user. The feature must belong to that plan. Include the start and exclude the end. Cancellation of renewal preserves paid access through the confirmed finite end. Revoke a fully refunded grant immediately upon verified refund. Quarantine ambiguous events including partial refunds for reconciliation, preventing new paid work for the affected grant.

A local status hint is display-only, scoped to the current account and cleared on switch, logout or revocation. Disconnecting never unlocks a metered action. Offer retry after reconnection with fresh authorization. Do not silently submit content later. Preserve guest entry, existing records, export and pending edits on expiry or downgrade. Cloud reads and export still require normal authorization. Account suspension blocks all ordinary cloud access. Cancellation of closure requires fresh authentication and rechecking the issuer state. Purge follows the separate closure policy.

## Delivery, retries and failure

1. Verify issuer authenticity and bind the provider reference to a server-owned subscription. Deduplicate by provider and event key in the same Billing transaction as the state update. Reject mismatched replays. Lock the subscription and serialize overlapping base grants per user. Reconcile conflicting or unordered events with the issuer before granting. A delayed renewal cannot undo revocation. A fresh purchase needs independent verified evidence.
2. Recheck access and grant under lock before reserving positive units per subscription, feature and operation. Bound the reservation by the shared period limit across channels. Reject mismatched retries. Commit once on success or release once on definitive failure. Reconcile unknown external outcomes before retry. Perform external calls outside database transactions. A refund racing a reservation must prevent unstarted work. Reconcile already dispatched work without retrying a charge.
3. After restore, block paid operations until current closure and issuer evidence are available. Billing events must never create personal ledger postings or remove user content. Exclude billing data from guest backups and workspace sync. Collect no advertising payload. Keep only aggregate reason counts in telemetry, excluding personal content, identities, provider references and amounts.

## Executable acceptance fixtures

Run `python -m doctest docs/102-entitlements.md` from the repository root. The [vectors](102-entitlements.json) use synthetic account A, one feature and UTC seconds relative to a fixed epoch. A principal denotes an already verified session with ordinary permissions. A dash means no valid principal or binding. The last column is eligibility for new paid work only. The oracle assumes commercial evaluation is enabled in isolation.

```py
>>> import json
>>> from pathlib import Path
>>> rows = json.loads(Path("docs/102-entitlements.json").read_text())["cases"]
>>> def eligible(channel, principal, link, state, now, online):
...     if not online or principal != "A" or channel not in {"web", "android", "bot", "mini"}:
...         return False
...     if channel in {"bot", "mini"} and link != principal:
...         return False
...     return state in {"active", "nonrenewing"} and 10 <= now < 20
>>> len(rows) == len({row[0] for row in rows}) == 18
True
>>> [case for case, *args, expected in rows if eligible(*args) is not expected]
[]

```

B3.2 must run these cases against the server with issuer doubles and verify concurrent reservation, event replay, logging and zero personal ledger writes. B3.3 must verify cache clearing and preserved records on both clients. Keep issuance and paid actions disabled on rollback. Retain reconciliation evidence under the approved retention policy. Pricing, limits, commercial retention, provider choice and any future advertising require owner review.
