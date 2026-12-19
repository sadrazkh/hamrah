# W09 · Online schedule changes and task recovery

| Field | Value |
|---|---|
| Status | Implemented for scheduled occurrences and their parent tasks in the web account |
| Owner | Web · [task controls](../web/src/ui/CloudTasks.tsx), [command validation](../web/src/sync/cloud-tasks.ts) |
| Dependencies | [Planning guarantees](44-planning.md), [foreground refresh](55-web-sync.md), [web session](50-web-connected.md), [API contract](20-openapi.json) |

## User outcome and scope

Move one open occurrence, put an entire task in the server trash or restore it within 30 days. A separate form asks for confirmation on each action. Changing one occurrence leaves its siblings intact. The UI identifies the Gregorian date, optional local time and time zone. The bilingual confirmation for deletion explicitly covers the parent and all occurrences. Clearing the time cancels the occurrence reminder. Guest rows are independent. This slice excludes offline command queues, permanent purge and automatic scheduling.

## Invariants and examples

- Require the server capability, a matching session and workspace, the original epoch and a free command slot. Pause edits during a guest transfer. Recheck the selected version before push. Never substitute newer proof into an old confirmation.
- For example, moving a 15:00 occurrence to 10:30 sends one `MoveOccurrence` with that occurrence ID and version, `plannedDate`, `plannedTime` and the existing `timeZone`. Omit `plannedTime` to clear it. A completed occurrence must be reopened first.
- `TrashTask` carries the observed parent version and `calendarVersion`. If active time blocks prevent deletion, show the refusal. Do not silently detach active blocks. Read trash in pages via `GET /v1/sync/trash`. The current page is scoped to the current epoch and revision. `RestoreTask` sends the deleted version and an empty payload. The server enforces expiry.
- Use a new operation ID once per action. [Transport](../web/src/sync/cloud.ts) checks the original receipt on a lost response. Confirm an accepted command against the pulled replica, matching entity, epoch, version and applied revision. A stale selection or conflict triggers a pull. If the result is still unknown, hide the old list until a refresh. Never repeat the push as part of recovery.

## Acceptance, delivery and rollback

Run `npm run typecheck` and `npx --no-install tsx --test tests/cloud.test.ts tests/cloud-tasks.test.ts tests/foreground.test.ts` in the web directory. The [task tests](../web/tests/cloud-tasks.test.ts) exercise lost replies, invalid civil dates, cleared time, pagination, archive and restore, and outdated versions. The [connected fixture](53-live.md) defines the separate server acceptance environment. Installed PWA and device accessibility checks remain open.

No schema, credential or endpoint change. Deploy the supporting commands before the bundle. Disable individual controls via the host command list or roll back the web bundle. Keep the existing guest database, replica, receipts and server trash. The server can read archived content within the retention window.
