# D3 · Local assistant style and daily overview

Decision D-012. Guest and connected capture on Android and web have independent, device-local presentation settings. Open **Assistant style** below the heading. Set a name for the assistant, choose neutral, friendly or formal, and independently toggle a brief reply and decorative emoji. Changes are immediate. Reset affects only this space. Both languages keep the same preferences.

## Behavior

- Today shows unfinished tasks due today and unfinished tasks from earlier days using the existing Tehran day boundary. It ignores completed and future tasks. The summary always uses today even when web history is expanded.
- Cloud shows ready and incomplete draft counts, with a reminder to resolve missing details. Only the heading and guidance use personality. Brief mode removes the optional hint. Existing consent, balance warning, amount, unit, missing-field and independent approval controls remain unchanged.
- Names are plain text limited to 24 UTF-16 units. Allow letters, decimal digits, spaces, hyphens and Persian half spaces. Do not enter sensitive information. Browser local storage uses a guest key or workspace ID. Android private preferences use a guest key or server, owner and workspace. Reset before sharing the device. Settings survive sign-out and are outside the protected ledger and portable backups.
- No new endpoint, database migration, cloud preference sync, automated learning, aliases or external provider. Roll back by removing the components from the two composer surfaces on each platform. Preference keys can remain unused.

## Verification

Run the regular Android unit suite including AssistantStyleTest and web unit and Playwright suites including style.test.ts and style.spec.ts. Check both languages, narrow screens and large fonts. With a guest nickname set, switch to a new cloud space and check the neutral default. Verify a missing amount still needs review in brief mode and that changing tone never submits a command.
