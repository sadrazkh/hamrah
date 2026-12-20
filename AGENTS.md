# Working on Hamrah

## Start here

1. Read [handoff](HANDOFF.md), [current tasks](NEXT_TASKS.md), [current scope](ROADMAP.md), [owner decisions](docs/01-product.md), [technical index](docs/AGENTS.md) and the [implementation report](docs/42-connected.md).
2. Choose one open slice from the current queue. Map its parent via [planning IDs](docs/67-phase-planning.md) to historical [work items](docs/37-work-items.json). Check its prerequisites, allowed write paths, reference files, tests and rollback. Old planning status describes the design baseline. Check the report, code and CI for actual delivery. Honor the user's current scope and preserve unrelated edits.
3. Identify the affected decision IDs, acceptance cases, data owner and failure modes. Define a failing example before changing behavior. If the task affects several modules, specify who owns the transaction.
4. Implement one coherent change. Update the implementation, tests, machine-readable contract, English technical spec and affected customer guidance together. Verify the change, review the staged diff and record evidence. Commit and push each completed section to the requested repository. Never force-push or rewrite published tags.

## Repository map

| Path | Responsibility | Verification |
|---|---|---|
| `docs/` | Designs, decisions, contracts and examples | `python tools/specs/check.py` and [spec rules](docs/AGENTS.md) |
| `tests/fixtures/` and `tools/conformance/` | Cross-client fixtures and schema checks | `python -m unittest discover -s tools/conformance -v` after installing its requirements |
| `android/` | Kotlin, Compose, Room | From this directory run `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug`. Use `.\gradlew.bat` on Windows. |
| `web/` | React, TypeScript, IndexedDB, PWA | From this directory run `npm ci`, `npm test`, `npm run build`, `npx playwright install chromium`, `npm run test:e2e`. |
| `server/` | .NET 11 modular monolith | From this directory run `dotnet restore --locked-mode` then `dotnet test Hamrah.slnx --no-restore` with a disposable PostgreSQL 18 database named `hamrah_test` in `HAMRAH_TEST_DATABASE`. |
| `deploy/` | Harbora handoff and Linux CI smoke checks including [cross-client acceptance](docs/53-live.md) | From the root run `bash deploy/verify-image.sh` on an isolated Docker host. This starts disposable containers. |

## Guardrails

- Use English for agent instructions, technical specifications, machine-readable metadata and development templates. Keep Persian customer copy, README files, localized examples and fixture strings in their intended language. Preserve stable IDs, paths and field names.
- Local guest use requires no login. Cloud sync, external processing, bank SMS and backups are separate choices. Never upload local records as a side effect of signing in.
- Never guess a missing scale, spend money on behalf of a user, post without confirmation or discard a remaining proposal when the user confirms a sibling. Store whole IRR and enforce balanced entries.
- Use only synthetic examples. Never commit credentials, local configuration, debug keys, database files, browser profiles, recordings, SMS text or personal backups. The public repository reserves rights under [LICENSE](LICENSE).
- Harbora deployment and tester distribution belong to the owner. Prepare the deployment inputs and report CI results. Do not execute a remote release or publish an APK without a specific request.
- In the handoff, separate verified behavior, intended behavior and unverified risks. Include the commit, changed contract, tests run, failures, migrations, rollback and outstanding device checks. Never infer hardware results from a build or a simulated run.
