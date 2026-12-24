# Guest prototype 0.1.0 release record

**Status** — Historical evidence for guest-v0.1.0. See the latest report for additional tests and server work.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Two-minute walkthrough

Use synthetic data only. Local records may disappear when clearing browser data or removing the application. This build did not implement cloud recovery or application-level database encryption.

1. In a fresh workspace enter “Spent 250 on coffee. Call Sara tomorrow at 9 am.” or «۲۵۰ برای قهوه دادم، فردا ساعت ۹ با سارا تماس بگیرم».
2. Leave the amount unresolved and save the call only. Reopen. One task for tomorrow at 09:00 and the unfinished purchase remain. An occurrence does not imply a system notification.
3. Select 250,000 toman and acknowledge the unknown balance. Expect two equal 2,500,000 IRR lines and no duplicate call.
4. Change the purchase to 280,000 toman. A reversal and replacement preserve the original entry and business date. Net spending is 2,800,000 IRR.

## Delivered surface

Local deterministic Persian and English rules handle a purchase or an [income](46-assistant.md#income), a one-time task, field correction and approval. Wallet and bank support three expense categories, distinct unknown versus zero opening, and per-account allow, warn and block policies. Exact rial amounts are shown in toman when divisible by ten. Relative dates use Tehran. Manual dates are Persian in the Persian interface and Gregorian in English. The [web](web-guest-editing.md#typed-dates) stores the same ISO day for both.

Android 8+ uses Kotlin, Compose and Room under `app.hamrah.guest`. Multiple drafts are possible. The React and TypeScript PWA keeps one active review in IndexedDB and caches the shell separately. Offline reopening requires an initially successful activation, retained storage and the same browser origin and profile.

## Verification at the tag

| Suite | Observed result |
|---|---|
| Shared | 4 passed for shape, money, receipt sequences and shared fixtures. |
| Web | 13 unit tests, type checking and production build passed. |
| Chrome | 7 Playwright tests passed including offline tab reopening, task-only save, blocked posting, correction, cache eviction and simulated quota failure. |
| Android | 5 logic and 4 Room tests passed under Robolectric. Debug application and device test package built. APK v2 signature verified. Lint reported no errors or warnings. |

A verified local SDK archive was used to work around dependency download restrictions. No build caches or keys were committed. D02 initially ran every component. Browser tab recovery did not establish installed-PWA recovery. Device tests, real disk exhaustion and the full Q01 checklist were outstanding at this tag.

This release included no server, accounts, remote inference, sync, backups, speech, bank SMS, Telegram, recurring schedules or attachments. See the [subsequent report](41-server.md) for changes.

## Related artifacts

- [37-work-items.json](37-work-items.json)
- [34-first-flow.md](34-first-flow.md)
- [36-delivery.md](36-delivery.md)
