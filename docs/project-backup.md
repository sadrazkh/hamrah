# P2.6 · Portable project backup

The owner moved portable project restore out of P2.2 into this separate acceptance slice. P2.2 covers connected project changes, cached task membership and sync. The existing [guest backup](57-portable-backup.md) remains a point-in-time guest export. A cloud replica, operation receipt or pending link must never be copied into it.

Before implementation, review a guest data model and migration for projects, one project per task, goal definitions and immutable manual milestones. Decide how to represent Finance-backed goals without assuming an authenticated ledger. Use an explicit payload version when project records first appear. Keep all four existing readers and retain the established authenticated envelope. Review limits on record count and reference validation before building the preview.

Require a fresh destination and explicit restore confirmation. Detect duplicate IDs, orphan task and goal links, dates outside supported ranges, repeated milestones and incompatible goal sources before any write. Preserve stable IDs and civil dates. Test failure and cancellation before the transaction, rollback during writes and reopening after success. Exchange synthetic archives between both platforms and verify that earlier archives restore with no project records.

Remove the new writer for rollback while keeping compatible readers and installed data. Track cloud disaster recovery and cross-device replica reconciliation separately.
