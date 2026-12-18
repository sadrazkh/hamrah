# Client architecture decision

**Status** — Accepted choice 2 under D-019. Performance thresholds are proposals.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Surface ownership

| Surface | Chosen stack | Boundary |
|---|---|---|
| Android | Kotlin, Jetpack Compose, Room | Native storage, optional speech, SMS, background jobs, notifications and operating-system credentials. |
| Web and PWA | React, TypeScript, IndexedDB, service worker | Cache versioned public assets only. Guest records and pending commands remain separate from the shell. |
| Mini App | Shared React components and validated Telegram adapter | Treat the embedded browser as a connected channel. Avoid durable secrets or a promise of full offline parity. |
| Bot | C# transport adapter | Shared server workflows and authorized private-chat projections. |
| Public site | Lightweight accessible pages | Explain the product without loading the signed-in application or model packs. |

## Options considered

A shared web UI inside a Capacitor shell (choice 3) reduces duplicate screen work for the first two testers. It still requires Kotlin for bank SMS, background execution, reliable notifications and local inference. A safe hybrid design uses native SQLite as the sole Android authority, bounded typed calls and invalidation events. Passing PCM buffers, large ledgers, tokens or arbitrary commands over a JavaScript bridge increases latency and exposure. A web renderer must be counted in process memory.

The native approach duplicates some interaction code and requires coordinated releases. It gives direct control over startup, lifecycle, permission prompts, accessibility, large lists and CPU inference on constrained hardware. Both approaches need the same consent rules, synchronization engine, server and provider budget. Flutter introduces Dart and separate integration work for Telegram and the existing web stack. Kotlin Multiplatform could share domain code but adds cross-target packaging and does not replace the required web surface.

## Shared contract

Share stable operation schemas, state transitions, money and date vectors, error taxonomy, design tokens, semantic labels and acceptance scenarios. Never synchronize database files, ORM entities, platform permissions or raw notification state. Android and web may use different local schemas. Verify observable results against a fixed clock in both languages.

Keep Today usable before optional work starts. Load speech on demand, validate downloaded packs before activation, retain the previous valid version and permit cancellation. Keep notifications best effort, deduplicated and rescheduled after clock or zone changes. Treat browser persistence as revocable. Announce readiness only after checking storage and the complete shell. Never discard drafts during schema or cache upgrades.

## Reconsideration criteria

Use matched release builds on a 3 GB Redmi Note 9 with 5,000 transactions, 500 tasks and identical audio. Record 20 cold launches, 50 offline commands, cold and warm 10-second utterances, peak total memory, 20 background switches, reminder reliability and SMS handling without an open screen. Compare implementation effort for four representative changes. Use [the scoring protocol](05-evaluation.md). Revisit the architecture only if the alternative meets the same correctness, device, privacy and maintainability constraints. Android and web delivery proceeds in parallel.

## Related artifacts

- [02-experience.md](02-experience.md)
- [03-ai.md](03-ai.md)
- [09-ledger.md](09-ledger.md)
- [07-backend.md](07-backend.md)
- [08-sync.md](08-sync.md)
- [36-delivery.md](36-delivery.md)
- [38-work.html](38-work.html)

## Technical references

- [capacitorjs.com — android](https://capacitorjs.com/docs/android)
- [capacitorjs.com — android](https://capacitorjs.com/docs/plugins/android)
- [developer.android.com — broadcasts](https://developer.android.com/develop/background-work/background-tasks/broadcasts)
- [developer.android.com — Telephony.Sms.Intents](https://developer.android.com/reference/android/provider/Telephony.Sms.Intents#SMS_RECEIVED_ACTION)
- [developer.android.com — managing webview](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview#termination-handle)
- [support.google.com — 10208820](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en)
- [developer.android.com — offline first](https://developer.android.com/topic/architecture/data-layer/offline-first)
- [developer.android.com — room](https://developer.android.com/training/data-storage/room)
- [developer.android.com — insecure webview native bridges](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges)
- [capacitorjs.com — storage](https://capacitorjs.com/docs/guides/storage)
- [developer.mozilla.org — Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
- [github.com — tinyasr](https://github.com/dkaraush/tinyasr)
- [developer.android.com — guides](https://developer.android.com/ndk/guides)
- [developer.android.com — persistent](https://developer.android.com/develop/background-work/background-tasks/persistent)
- [github.com — capacitor background runner](https://github.com/ionic-team/capacitor-background-runner)
- [developer.android.com — alarms](https://developer.android.com/develop/background-work/services/alarms)
- [capacitorjs.com — local notifications](https://capacitorjs.com/docs/apis/local-notifications)
- [developer.android.com — behavior changes all](https://developer.android.com/about/versions/15/behavior-changes-all#enhanced-stop-states)
- [core.telegram.org — webapps](https://core.telegram.org/bots/webapps)
- [docs.flutter.dev — platform channels](https://docs.flutter.dev/platform-integration/platform-channels)
- [kotlinlang.org — multiplatform share on platforms](https://kotlinlang.org/docs/multiplatform/multiplatform-share-on-platforms.html)
- [developer.android.com — memory management](https://developer.android.com/topic/performance/memory-management)
- [developer.android.com — performance](https://developer.android.com/develop/ui/compose/performance)
- [developer.android.com — launch time](https://developer.android.com/topic/performance/issues/launch-time)
- [developer.android.com — macrobenchmark overview](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-overview)
