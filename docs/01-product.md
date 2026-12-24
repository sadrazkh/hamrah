# Product requirements and decision register

**Status** — Owner decisions through D-067. Feature coverage describes the target product. Consult the implementation report before claiming availability.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Product goal

Help someone capture a purchase, obligation or plan in a single message, fix uncertain details with minimal effort and understand both money and time on Today. Start with two real testers and synthetic records. Measure successful corrections, duplication and abandonments before broad distribution.

## Channel responsibilities

| Surface | Required experience |
|---|---|
| Android | Native guest storage, forms and local suggestions. Add optional speech packs, permission-based SMS, notifications and opt-in sync. |
| Web and PWA | Same core workflow, local storage with an explicit readiness indicator, responsive keyboard-accessible UI. Installation is optional. |
| Public site | Explain capabilities and limitations accurately, including recovery, privacy and the difference between design and delivered behavior. |
| Telegram bot | Private conversation, speech and typed capture, concise review buttons, text correction and reports. |
| Telegram Mini App | Detailed review, editing, calendar and reports in an authenticated connected session, independent of Android installation. |

## Capability map and release order

Start with capture, proposal review, Today and recent activity. Extend planning to time blocks, projects, goals, habits, notes, journal, focus sessions and reminders. Extend finance to accounts, transfers, categories, budgets, debt, partial settlements, loans, checks, rent and savings goals. Calendar commitments and planned costs must remain separate from actual payments.

After the local slice, complete optional cloud access, safe import and recovery. Verify Android speech, bank coverage and Telegram independently. Later, extract candidate fields from receipts, invoices, screenshots, schedules, handwriting and statements using the same review and duplicate checks. Treat backup import as a separate trust boundary. Defer behavioral learning, advanced analytics, shared management, investment assets and end-to-end encrypted cloud spaces pending explicit decisions.

## Open decisions

Decide the speech pack and budget from device evidence, supported banks, notification previews, temporary transcript retention, stable passkey origin, production application ID, release signing and ambiguous time defaults before shipping those features. Proposed technical defaults do not extend the approved scope.

## Owner decisions

| ID | Decision and implications |
|---|---|
| D-001 | Launch in Iran with Persian and English, including RTL and LTR layouts. |
| D-002 | Use Today as the main surface with a readily accessible assistant. |
| D-003 | Give planning and personal finance equal depth. Make secondary modules hideable without deleting records. |
| D-004 | Support budget and mid-range devices. Keep startup independent of large models. |
| D-005 | Allow local use without registration and make synchronization optional. |
| D-006 | Offer a complete independent connected route through the Telegram bot and Mini App. |
| D-007 | Start with commands. Defer advanced analysis and behavioral learning. |
| D-008 | Let the assistant propose creation, editing, deletion and bulk actions subject to review. |
| D-009 | Ask only about unresolved fields. Offer short choices and a custom value or fresh text. |
| D-010 | Require explicit acceptance before scheduling or rescheduling. |
| D-011 | Support Android banking SMS with permission, local filtering, duplicate review and confirmation. |
| D-012 | Allow configurable assistant tone and visible preferences. |
| D-013 | Use one owner per personal space initially. Keep future sharing feasible. |
| D-014 | Allow future paid plans or advertising without mixing billing and personal accounts. |
| D-015 | Schedule image and file understanding for a subsequent phase. |
| D-016 | The original open-source proposal is superseded by D-063 and D-065. |
| D-017 | Online processing may use external APIs or free models under the user's consent and cost controls. |
| D-018 | Include Redmi Note 9 in performance testing. |
| D-019 | Use native Kotlin and Compose for Android, React and TypeScript for web, PWA and Mini App. |
| D-020 | Use C# in a modular monolith. |
| D-021 | Organize features as vertical slices with domain rules and separate command and query responsibilities. |
| D-022 | Use PostgreSQL as the authoritative connected store. |
| D-023 | Use double-entry accounting. |
| D-024 | Implement optional custom sync inside the backend. |
| D-025 | Support only Iranian money in v1. Store integer IRR, display toman by default and allow unit switching. |
| D-026 | Include notes and journal in opt-in sync. |
| D-027 | Clamp a missing monthly date to month end by default, configurable per schedule. Retain the original day. |
| D-028 | Configure unknown and negative balance policies separately for each account. |
| D-029 | Installments, checks and rent due dates create reminders and drafts only. Confirm actual payments. |
| D-030 | Attach paid entitlements to the user across devices and Telegram. |
| D-031 | New accounts warn for unknown or negative balances and accept a confirmed override. |
| D-032 | Apply expense corrections to the original business date. Preserve the actual correction time. A person may change the business date in a reviewed correction. |
| D-033 | Use one project per module with feature folders and architecture tests. |
| D-034 | Use one DbContext per module and a shared connection and transaction per multi-module command. |
| D-035 | Use ASP.NET Core MVC controllers, filters and model binding. |
| D-036 | Target .NET 11 with compatible data packages. |
| D-037 | Use direct dependency injection and an explicit workflow coordinator. |
| D-038 | Use REST for commands and exchange, GraphQL for flexible reads. SignalR carries invalidation hints only. |
| D-039 | Start with first-party clients and registered queries. |
| D-040 | Support the previous protocol for at least six months after its replacement becomes available. |
| D-041 | Prefer passkeys. Provide email and password as fallback, optional Google and later SMS login. |
| D-042 | Keep guest and existing account spaces separate until preview and explicit transfer or merge. |
| D-043 | Show full financial and planning details in private Telegram messages. Journal requires an explicit request. |
| D-044 | Start with ASP.NET Core Identity and application-specific tokens. Revisit OIDC when necessary. |
| D-045 | Plan a future reviewed support recovery route in addition to automated recovery. |
| D-046 | Offer optional biometric or device-credential lock on first launch. |
| D-047 | Protect cloud disks and backups with encryption and enforce detailed access controls. Defer separate text encryption. |
| D-048 | Remove server-held audio immediately after processing or cancellation, with a one-hour ceiling for unfinished uploads. |
| D-049 | Support encrypted local exports and optional automatic backups to a user-chosen destination. |
| D-050 | Use one PostgreSQL 18 database, one schema and one migration history per module. |
| D-051 | Share one Guid-keyed product and Identity user record in Access. |
| D-052 | Generate UUIDv7, accept existing UUIDv4 and use workspace plus record ID for scoped keys. |
| D-053 | Retain trashed tasks and notes for 30 days unless purged sooner. |
| D-054 | Retain incremental changes and deletion markers for 180 days. |
| D-055 | Use base backups and continuous archiving. Target 15 minutes RPO and four hours RTO, subject to restore drills. |
| D-056 | Allow 30 days to cancel verified account closure. Suspend access, bot and sync immediately. |
| D-057 | Maintain a 14-day recovery window and the entire supporting backup chain. |
| D-058 | Deliver local Android and web in parallel. |
| D-059 | Use Hamrah for technical project names. Product branding and origins remain independent. |
| D-060 | Use one repository with separate design, client and server paths. |
| D-061 | Offer task-only confirmation beside an ambiguous amount. Confirm both once resolved. |
| D-062 | Begin implementation with common test vectors before parallel client work. |
| D-063 | Keep the repository public with all rights reserved for original work. |
| D-064 | Complete automated local acceptance before starting server implementation. Testers perform device checks later. |
| D-065 | Publish server code and documentation here. Prepare Harbora deployment inputs for the operator. Do not deploy to the live VPS. |
| D-066 | Default to ten minutes before a timed task. Allow an override or no reminder. Do not schedule an automatic reminder for a date-only task. |
| D-067 | Moving a recurring task defaults to the selected occurrence only. Preserve the original series anchor and all other slots. |

## Related artifacts

- [10-customer.html](10-customer.html)
- [README.md](README.md)
- [06-architecture.md](06-architecture.md)
- [07-backend.md](07-backend.md)
- [09-ledger.md](09-ledger.md)
- [08-sync.md](08-sync.md)
- [11-domain.md](11-domain.md)
- [15-backend-options.md](15-backend-options.md)
- [16-backend-design.md](16-backend-design.md)
- [17-module-map.json](17-module-map.json)
- [19-api-contracts.md](19-api-contracts.md)
- [26-security-design.md](26-security-design.md)
- [29-physical-options.md](29-physical-options.md)
- [30-physical-design.md](30-physical-design.md)
- [36-delivery.md](36-delivery.md)
- [35-review.html](35-review.html)
- [40-local.md](40-local.md)
- [03-ai.md](03-ai.md)
- [05-evaluation.md](05-evaluation.md)
- [02-experience.md](02-experience.md)
- [04-interface.html](04-interface.html)
- [18-api-options.md](18-api-options.md)
