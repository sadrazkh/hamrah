# D1.2 · Android recurring occurrence scope

Open a connected recurring occurrence in the calendar. The ordinary editor continues to target just one occurrence and uses the existing offline queue. The future-series option is online and checks support for both preview and apply. It uses the original slot as the boundary and retains the frequency, interval and month policy.

The preview shows affected dates and the old and new reminder state in Persian or English. A timed edit uses the configured lead. A date-only edit omits time, zone and lead from the future-series request. The client matches the returned rule, task, operation, epoch and revision before enabling confirmation. It leaves the replica and device schedule untouched during review. A stale review requires a new preview.

Apply uses the ordinary sealed pending command and receipt flow. Refreshing confirmed rows reconciles the reminder records and schedules only the authoritative state. The unit tests cover date-only payloads, preview correlation, changed or cancelled reminders, and uncertain receipt handling with synthetic records. Use the Gradle unit, debug assembly and lint suite for verification. Physical notification delivery remains in D1.3. To roll back, hide future-series review while retaining existing move, pull and receipt handling.

The combined application passed 181 Android tests with two conditional skips. Both debug packages assembled and lint passed. The receipt fixture uses the same replica projection as the connected project reader.
