# P3.1 habit check-ins and focus transitions

Planning owns habit definitions, check-ins and focus sessions. The existing sync push transaction authorizes the workspace, serializes changes through its stream and persists the operation receipt. Snapshots include the three new record kinds and habit recurrence rules. P3.2 adds client controls and timers. Existing clients can carry unknown records in their replica cache while rendering their known kinds.

## Habits

- `CreateHabit` takes a title, mode, anchor date, end date and frequency. The default zone is Asia/Tehran and the default calendar is Persian with clamping. The first server slice accepts a span of at most 365 days. Date inputs are ISO civil dates. The daily mode allows one completion per scheduled date. The counted mode permits positive integer events, each with a separate UUID. The target is an integer from 1 to 10000 and defaults to 1.
- `CheckInHabit` uses its own entity ID and takes `habitId`, `localDate`, `occurredAt` and optional `value`. The instant must represent the supplied local date under the habit zone. Only real recurrence dates are accepted. A skipped short month has no slot. An expected past date with no stored check-in is missed, determined from the rule and supplied date range. No automatic check-in row is added for a missed day.
- The database enforces uniqueness across workspace, habit, date and slot key. The daily slot key is `daily`. A counted slot key is the check-in entity UUID. The same submitted operation returns its receipt. A different operation trying the same fixed slot reports a version conflict.

## Focus

- `StartFocus` creates a running session. `PauseFocus`, `ResumeFocus` and `StopFocus` require the currently displayed version. Every operation takes an explicit offset-aware `at` instant. Times are normalized to millisecond precision.
- A workspace has at most one running or paused session. Starting before the end of an existing session is rejected. Each transition advances the version and must occur at or after the last transition. Pausing an already paused session and resuming a running session are rejected.
- A resume or stop while paused adds that pause interval to the saved total. Snapshot durations are decimal millisecond strings. Active duration at the last accepted transition equals elapsed duration minus paused duration. An active clock can be projected locally from the last transition. Stale versions and replays cannot add to the pause total.

## Verification and rollback

The [synthetic input fixture](../tests/fixtures/habit-focus.json) is replayed by [the PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/HabitFocusTests.cs). The Planning migration adds three tables. No device or background scheduling behavior is part of this server slice. To roll back, remove both the command advertisement and routing while retaining the tables and replica records.
