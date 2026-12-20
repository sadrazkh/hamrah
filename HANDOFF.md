# Hamrah engineering handoff

Product snapshot `63bd75d` on `main`. Read [AGENTS.md](AGENTS.md), then [NEXT_TASKS.md](NEXT_TASKS.md). Use [technical references](docs/AGENTS.md) for the chosen slice. The [weighted estimate](docs/45-progress.md) is 62.5 delivered and 37.5 outstanding. Planning work earns no feature credit. Verify the current checkout and CI before relying on this snapshot.

## Start a session

```sh
git status -sb
git log -5 --oneline
python tools/specs/check.py
python tools/specs/execution.py --ready Sol
python tools/specs/execution.py --task T2.1
```

Suggested request for GPT-6.2 Sol

> Read AGENTS.md, HANDOFF.md and NEXT_TASKS.md. Inspect the T2.1 brief and current tests. If still ready, implement its bilingual private Telegram draft fixtures and checks. Keep deployment and live credentials out of scope. If it is already done, select another ready Sol task. Respect write boundaries, document in English, run the relevant checks, update evidence and regenerate the queue. Commit and push each verified slice. Report in Persian with commit, CI and remaining risks. Escalate sensitive decisions to Astra 6.3.

## Parallel work

- Sol can start T2.1 with synthetic cards, A4.1 with browser regressions and S1.1 with Android parser examples. Allocate separate spec files to the two writers under docs. T2.2 follows the cards. T2.3 belongs to Astra 6.3 before real writes.
- Astra 6.3 can start T1.1 for independent Telegram identity, R1.1 for account closure or F2.1 for portable payments. Keep Telegram contract writers on separate fixtures or serialize them. Reserve one integrator for shared contracts, migrations, global indexes and the queue.
- Use `python tools/specs/execution.py --ready "Astra 6.3"` to find complex work. These are owner-selected routing labels. The repository cannot switch models. If the requested model is unavailable, continue independent ready work and preserve the review request.
- Use Sol for bounded UI, adapters, fixtures, automation and operator instructions. Route changes to money, identity, authorization, privacy, cryptography, destructive migrations, replay or conflicting replicas to Astra 6.3 for design and review. If a Sol brief crosses these boundaries, split it before changing the sensitive behavior.
- Prioritize protection and test preparation alongside the main user flows. Next come daily use and Telegram, then additional planning and finance, then attachments and entitlements. Parent priorities, difficulty, weights and completion gates live in the [phase table](docs/67-phase-planning.md). The [Persian planner](docs/68-phases.html) preserves user-owned phase numbers.

## Read the current implementation

- Guest Android and web work locally. Username and password are the current cloud path. Defer email verification and passkeys per [access](docs/69-username.md). Sign-in never uploads guest data. Preserve separate spaces until reviewed transfer. Check [guest import](docs/48-guest-import.md) and [backup](docs/57-portable-backup.md) for supported record types.
- Cloud tasks, receipts and ledger changes share a modular C# host and PostgreSQL. Preserve the single transaction owner, module boundaries, integer IRR, default toman display, original effective date and immutable corrections. [Cloud dues](docs/86-cloud-dues.md) represent scheduled obligations. Only confirmed payments post. A timed task defaults to ten minutes' notice and edits target one occurrence.
- [Mixed commands](docs/89-structured.md) and [speech](docs/90-online-voice.md) require reviewed proposals. Confirming a task must preserve an ambiguous expense. Keep hosted processing opt-in. The [SMS build](docs/91-bank-receiver.md) is separate. Preserve a permission-free standard build.
- [Private Telegram](docs/92-telegram.md) has existing-account pairing and separately consented Today reads. Review Access migrations TelegramPairing and TelegramToday before staging. Telegram-only enrollment, writes, Mini App sessions and real Telegram acceptance remain open. No implicit journal delivery.
- Keep experimental suspension and external services disabled by default. [Staging](deploy/README.md), signing, real devices, real providers, paid operations and releases are operator actions. Never infer them from CI. Never put secrets, private data or owner phase exports in this public repository.

## Update the queue

1. The source files are [access and operations](docs/93-access-tasks.json), [channels and assistant](docs/94-channel-tasks.json) and [domain and clients](docs/95-domain-tasks.json). Search by stable ID. The [original work graph](docs/37-work-items.json) and offline work browser preserve historical acceptance IDs. Current slices refine them.
2. Check `baseline` against code and read `refs`. Claim one ready slice and coordinate file ownership within `paths`. Always include affected tests, specs and queue metadata. If additional product paths are necessary, narrow and record them first. Preserve unrelated work. Start with a failing example and check every `accept` condition, `verify` and `rollback`.
3. A dotted `needs` entry blocks on that exact slice. A bare ID blocks on the entire parent including its parent gates. Synthetic work can precede live acceptance. A nonempty `gate` requires external evidence. Clear it only after recording the resolution. A separate `activation` condition governs real enablement even after code completion. R1.4 stays disabled through the R2 recovery drill. F3.1 requires new scope approval.
4. Only after verification add an `evidence` string with a test/report reference, observed result and remaining limits. Leave incomplete work open. Keep any activation restriction visible. Regenerate with `python tools/specs/check.py --refresh`. Update the estimate, phase rows and Persian progress display together only when justified. Never award points by counting slices.
5. Run `python tools/specs/check.py` and `python -m unittest discover -s tools/conformance -v` plus affected suites from AGENTS.md. Inspect staged changes, commit and push each coherent section. Record CI status, rollback, migration requirements and untested cases. Do not tag, deploy or publish tester artifacts without a separate request.
