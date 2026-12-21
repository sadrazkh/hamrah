# P3.2 web guest routines

Open All records and then Habits and focus. Daily habits start on the current Tehran civil date. A habit can be checked in once per day. Hide and show keep its check-in history. A missed day is an elapsed daily slot without a check-in. The device timezone does not change the business date.

The focus timer saves the last accepted transition and accumulated active milliseconds in the guest workspace. A paused checkpoint remains paused across reloads. Resume counts active time after the checkpoint. A backwards wall clock cannot subtract time. Sessions remain local and have no timer notifications. The app gate covers this surface. A workspace supports up to 100 habits and each habit can store up to 3660 check-ins. Connected reconciliation and queued account writes are outside this guest slice.

Edits compare the current guest scope and saved routine state in one IndexedDB transaction. A stale tab must read the latest state before changing it. The encrypted archive uses HMRB3 when it includes routines. It exports a running timer as a paused checkpoint without changing the source timer. Older archive versions remain readable.

Run the web unit, build and browser suites. The offline browser case covers a guest check-in, hiding a habit, reload while paused and explicit resumption. Unit cases cover Tehran midnight, repeated check-ins, clock rollback, stale writes and portable checkpoints.

## Connected workspace

Open Cloud account and then Cloud habits and focus. Account habits and the active focus checkpoint are read from the authorized workspace replica. Connected clients see changes through the existing foreground refresh and manual refresh. The cloud editor creates daily Tehran habits with a one-year limit and supports one check-in per scheduled day. It reads other server habit schedules without offering check-in in this editor. Guest hide and archive actions apply to guest data.

Account changes require a connection. With a valid offline grant the cached cloud panel is read-only, and the independent guest panel remains editable. No guest check-ins or focus checkpoints are automatically uploaded. Writes use the existing planning transaction, version checks, and opaque pending receipt marker. Review outstanding edits before submitting. If the response is lost, check its receipt and refresh the replica before trying another change.

The timer shows server-confirmed active time plus time after the last running transition. Paused and stopped sessions display the confirmed elapsed time. The client clamps time to the last transition when its clock moves backwards. A competing transition is handled by the existing conflict refresh.
