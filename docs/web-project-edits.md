# P2.2 · Web project editing and offline membership

This extends the [project history panel](project-history-web.md) and uses the existing [Planning commands](44-planning.md). Each action requires its advertised command. The UI is available in English and Persian. The user can collapse or reopen the panel. Archived projects are hidden by default. Show them to review their original civil dates, linked tasks, goals and progress. Archiving asks for confirmation. It freezes the project. Restoring visibility leaves the archive state unchanged. The existing task trash and restore flow preserves task membership.

## Online changes

Create a project with an optional start and deadline. To move a task, unlink it from its active project first, then select an unassigned task in the new project. Link the parent task ID, never an occurrence ID. A new goal takes a title, target, unit, optional due date and one progress source. Ledger goals use IRR and accept no manual input. For manual goals enter a positive whole increment and a valid Gregorian milestone day. Reject signed 64-bit overflow. The displayed total comes from the goal row. Milestone rows are shown separately in descending version order.

[Project controls](../web/src/ui/CloudProjects.tsx) use the existing account lock, planning marker, receipt lookup and refresh. Review version changes before logging progress again. The same receipt never adds to a client-side accumulator. A lost response leaves the original operation pending and blocks another planning write until reconciliation.

## Offline changes

Only a saved, explicitly authorized workspace can queue a link or unlink while offline. The [outbox](../web/src/sync/outbox.ts) retains an operation ID and the selected project and task IDs, titles and versions, alongside the normal source, session, device, workspace, epoch and revision. It uses the parent task key to prevent simultaneous pending changes to that task. Pending changes appear separately from committed membership.

Reconnect refreshes the replica before sending. A missing, changed or archived project, changed task or replaced account scope prevents automatic application. The pending request remains reviewable. Discarding it leaves the task in place. Select the target again to request a new link. A sent request with an uncertain outcome requires receipt lookup. Verify the task version and resulting assignment after refresh. A replacement epoch keeps the request in review. Background sending still requires its separate permission.

## Verification and rollback

Run `npm test`, `npm run build` and `npm run test:e2e` in `web`. [Unit tests](../web/tests/project-membership.test.ts) exercise stale task and project versions, an archived or missing target, receipt recovery for links and progress, civil dates and overflow. The [browser case](../web/e2e/projects.spec.ts) changes project state during offline use and verifies zero pushes and a surviving task after dismissal. These tests use synthetic browser responses.

The isolated checkout passed 209 unit tests, the production build, 45 Chrome cases, 71 conformance tests and the specification check. The initial browser test checked offline consent before the asynchronous grant completed. It passed after waiting for the saved state. Temporary loopback test ports were reset after the run.

Rollback hides the project forms while keeping the replica, pending entries and receipt readers. No migration or external service is required. This slice covers existing cloud tasks in the saved replica. Guest project data and pending cloud links are outside the [portable backup](57-portable-backup.md) contract. Cross-device portable restoration remains separate.
