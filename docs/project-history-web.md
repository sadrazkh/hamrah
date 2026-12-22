# P2.2 · Connected project and goal history

The connected planning panels on web and Android show projects from the current connected replica. A display filter hides archived projects by default. Choose a project to see its civil dates, linked tasks, goal targets and manual milestones in descending goal version. A Finance goal identifies the ledger as its progress source. The projection creates no progress operations.

This increment covers connected reading on both clients. Android rebuilds the replica at projection 9 while existing cursors and pending intents follow the usual snapshot procedure. Offline links, project mutations and portable restore remain open in P2.2. The current server exposes ArchiveProject but has no RestoreProject command. Reuse the server project and history projections and review that contract before adding an archive reversal. Remove the panel to roll back without altering replica data.

The isolated checks passed 197 web unit tests, 37 Chrome scenarios, the web build, 173 Android tests with two conditional skips, lint and both debug assemblies. The browser suite passed after freeing its fixed secondary port.
