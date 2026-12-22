# Remaining work by dependency and delivery risk

Updated after the P1.3 paired acceptance run. See the [execution queue](../NEXT_TASKS.md) and [handoff](../HANDOFF.md). These are suggested priorities for the owner. No phase is assigned. [Open the Persian phase planner](68-phases.html) locally to edit phase numbers, check dependencies, download or reload a JSON plan, and export a spreadsheet. Keep private plans outside the public repository.

## Reading the list

- The [weighted estimate](45-progress.md) credits 66 points and reserves 34. The first alpha earned 53. Remaining points already deduct the 13 subsequent credits. Each of P1 and F3 stays at zero to preserve saved phase IDs. Points measure relative remaining effort and integration risk in that model. They are neither days nor a device acceptance claim.
- Priority 0 protects data or enables a representative trial. Priority 1 enables daily use and the main channels. Priority 2 broadens coverage. Priority 3 covers later capture and commercial work.
- Difficulty is 1 for routine work, 2 for bounded UI work, 3 for a feature with an integration, 4 for complex coordination and 5 for high-risk identity, money, recovery or multi-platform work.
- Rows use local planning IDs. The source column refers to the [original work graph](37-work-items.json), whose historical prerequisites still apply to acceptance. In particular R1, R2 and R3 map to S08, O01 and Q02 respectively. A1–A4 split the acceptance and staging effort. A3 and A4 together gate full Q01 acceptance. A row can include operational prerequisites within its existing budget.
- Edges are completion gates, including proposed sequencing for this plan. Independent prototypes and synthetic fixtures can start sooner. Same-phase predecessors must finish first. Completed foundations are omitted. No gate authorizes deployment, real user data, paid services or distribution beyond the agreed test build.

| ID | Remaining scope | Source | Priority | Difficulty | Points | Requires |
|---|---|---|---:|---:|---:|---|
| A1 | Staging environment | Q01 | 0 | 3 | 1 | — |
| A2 | Android upgrade path | Q01 | 0 | 3 | 1 | — |
| A3 | Low-end Android acceptance | Q01 | 0 | 4 | 1 | A2 |
| A4 | Installed PWA and accessibility | Q01 | 0 | 3 | 1 | A1 |
| R1 | Account suspension and purge | S08/O01/Q02 | 0 | 5 | 2 | — |
| R2 | PostgreSQL restore drill | S08/O01/Q02 | 0 | 5 | 2 | A1, R1 |
| R3 | Cross-device recovery | S08/O01/Q02 | 0 | 5 | 1.25 | R2, A3, A4 |
| D1 | Schedule editor and notification delivery | S05 | 1 | 4 | 0.5 | — |
| D2 | Connected assistant review | S06 | 1 | 4 | 0.75 | — |
| D3 | Assistant style and Today | S06 | 1 | 3 | 0.5 | D2 |
| V1 | Speech benchmark | P01 | 1 | 4 | 1 | A3, A4 |
| V2 | Voice command integration | P01 | 1 | 5 | 1.5 | V1, D2 |
| S1 | Bank message parser | P02 | 1 | 3 | 0.25 | A3, A4 |
| S2 | SMS permission and posting | P02 | 1 | 5 | 1.25 | S1 |
| F1 | Obligation due dates | S04 | 1 | 4 | 0.25 | D1 |
| F2 | Installments, checks and rent | S04 | 1 | 5 | 0.75 | F1 |
| T1 | Telegram identity and linking | P03 | 1 | 5 | 1.25 | R3 |
| T2 | Private bot workflows | P03 | 1 | 4 | 1.5 | T1, D2 |
| T3 | Telegram Mini App | P03 | 1 | 5 | 3 | T1, A1 |
| T4 | Telegram voice and parity | P03 | 2 | 4 | 1 | T2, T3, V2 |
| I1 | Passkeys and optional login | S02/S03 | 2 | 4 | 1 | A1 |
| I2 | Live invalidation and scale | S02/S03 | 2 | 4 | 1 | A1 |
| P1 | Notes and journal (delivered) | S05 | 2 | 4 | 0 | — |
| P2 | Projects and goals | S05 | 2 | 4 | 2 | — |
| P3 | Habit and focus tracking | S05 | 2 | 3 | 0.25 | D1 |
| P4 | Scheduling suggestions | S05 | 2 | 4 | 1 | D1, D2 |
| F3 | Local budgets (delivered) | S04 | 2 | 3 | 0 | — |
| F4 | Savings targets | S04 | 2 | 3 | 1 | P2 |
| B1 | Public website | Product | 2 | 2 | 1 | — |
| B2 | Attachment capture | Product | 3 | 5 | 2 | D2, R1 |
| B3 | Account entitlements | Product | 3 | 5 | 2 | R3, T1 |

## Sequencing notes

1. Start staging and signing independently. Suspension and purge can use synthetic accounts before staging. Test restoring an older server without resurrecting deleted accounts. Verify both clients can recover accepted changes and keep pending writes without replay.
2. Continue series edits, broader assistant intents and payment recovery in parallel with synthetic Telegram workflows. Savings projections depend on goals. Require human confirmation at actual payment. A due date never creates a posted expense. Approval for a speech provider, data retention and supported bank senders remains with the owner.
3. Telegram identity gates both independent surfaces. The bot uses the same reviewed command path as first-party clients. Add voice after the common path is evaluated. Restrict journal output to explicit requests. Separate Telegram account creation from optional linking.
4. For each new record type budget localized UI, accessibility, permission checks, conflict behavior, version compatibility and both backup directions inside the feature. Retest recovery when the backup schema changes. The Q01 trial uses the [device protocol](06-architecture.md). Verify scheduling under actual platform restrictions.
5. Keep collaboration, investments, advanced analysis, behavioral learning and end-to-end encrypted cloud spaces outside this estimate. Revisit SMS login, manual support recovery and separate text encryption as follow-ups before promising them. Keep owner decisions, including pricing versus advertising, distinct from implementation.

## Maintaining the plan

The local planner embeds the row data in `script#backlog` with localized acceptance criteria and decision prompts. Update the table and data together. The work graph and planning IDs serve different purposes. Preserve IDs when moving work between phases and change the export schema if IDs change. Run `python tools/specs/check.py --refresh` to update model assignments and NEXT_TASKS. The conformance suite checks row consistency, acyclic prerequisites and remaining points against incremental credits.
