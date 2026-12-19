# O01 · Browser screen lock and scheduled guest exports

**Scope** · Optional, origin-local preferences. Preserve the [portable format](57-portable-backup.md), existing guest database and separate cloud stores. See [settings](../web/src/ui/Privacy.tsx), [gate](../web/src/storage/gate.ts) and [scheduler](../web/src/storage/schedule.ts).

## Behavior

- History opens app lock and automatic backup. Set a local password of 8–128 UTF-16 code units, confirm it and prove it on the next entry. Enabling or disabling broadcasts to open tabs. Unlock is per tab. Lock on launch, manual request and after a minute hidden. A verification failure keeps the app unmounted. A delayed retry begins after five failures and grows up to five minutes. Disable requires a current valid password.
- A screen lock only limits ordinary access through the UI. An origin script or a person with browser profile access can change client storage. The guest database remains unencrypted. This is separate from authentication to the server. Lost local passwords have no reset route in this release. Make a separate export before enabling.
- The lock record contains a random salt, a PBKDF2-HMAC-SHA256 verifier (600,000 iterations), attempt count and next attempt time. Keep it separate from the backup key. Never send either to the server.
- On a [directory-picker capable browser](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker) the user can choose a directory and daily or weekly exports. Require a separate file password and confirmation. Store a non-exportable Web Crypto derivation key, directory handle, guest space, frequency and checkpoint in IndexedDB. Origin access can still use this key. Stop removes the configuration without deleting existing files. The browser manages its own directory permissions.
- Create a new randomly named file immediately and subsequently when due. Keep previous files. Check on open, return and at fifteen-minute intervals while visible. Use Web Locks where supported. Workers must skip when the screen lock is configured. User agents may throttle or omit [periodic wake-ups](https://developer.mozilla.org/en-US/docs/Web/API/Web_Periodic_Background_Synchronization_API). Directory access that needs renewed consent is deferred. Check storage and select a folder again. A browser without directory access retains manual export.

## Acceptance and rollback

[Unit tests](../web/tests/gate.test.ts) exercise enrollment, wrong password, throttling and portable file keys. [Chrome tests](../web/e2e/privacy.spec.ts) verify restart, disable proof and a real sandboxed browser directory substituted for the native picker. The desktop file dialog and wake interval require device checks. To roll back, first disable the schedule and lock in the compatible UI. Preserve guest data. Older clients do not enforce this UI lock.
