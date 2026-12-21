# D3 · Local assistant style and daily overview

Decision D-012. Guest and connected capture on Android and web have independent, device-local presentation settings. Open **Assistant style** below the heading. Set a name for the assistant, choose neutral, friendly or formal, and independently toggle a brief reply and decorative emoji. Changes are immediate. Reset affects only this space.

## Behavior

- Today shows unfinished tasks due today and unfinished tasks from earlier days using the existing Tehran day boundary. It ignores completed and future tasks. The summary always uses today even when web history is expanded.
- Cloud shows ready and incomplete draft counts, with a reminder to resolve missing details. Brief mode removes the optional hint and decorative lead-in on replies. Existing consent, balance warning, amount, unit, missing-field and independent approval controls remain unchanged.
- Names are plain text limited to 24 UTF-16 units. Allow letters, decimal digits, spaces, hyphens and Persian half spaces. Do not enter sensitive information. Reset before sharing the device. Settings survive sign-out and are outside the protected ledger and portable backups.
- No new endpoint, database migration, cloud preference sync, automated learning, aliases or external provider. Roll back by removing the components from the two composer surfaces on each platform. Preference keys can remain unused.

## D3.1 presentation controls

- Choose Persian, English or the app language for assistant headings, guidance, clarification and completion. The existing app-language switch still controls labels, required review text, amount units and parser inputs. Locale changes never dispatch a command. Guest completion uses the existing confirmed outcome. Connected capture reports when suggestions are ready for review. Web adds a localized reply for confirmed cloud approval. Android keeps the existing cloud approval feedback and warning flow.
- Hide the optional summary and input tools separately. On web the guest choice hides the sample input. Android guest can hide the sample and voice shortcut. In connected spaces the optional toggle hides the online speech entry and, on web, the external model entry. Restoring settings restores these controls. Required fields, consent for shown tools, editable drafts, payment warnings and ordinary record views do not depend on these toggles. Hiding an input tool closes its transient session while preserving the composer text and stored records.
- Guest preferences belong to the local guest seat and survive a guest backup restore on the same installation. Settings are excluded from that backup and do not travel to another device. Android keeps its existing origin, owner and workspace key. Web uses the account and workspace together. Web cloud profiles saved before D3.1 use a workspace-only key with no account identifier. They are retained for rollback and are not loaded by the new account-scoped editor. Reset clears only the active scope and restores visible tools, app language and default style.
- To roll back, ignore the new presentation keys and leave them stored. Keep all review, ledger, consent and outbox state. Keep the existing app-language settings.

## Verification

Run the regular Android unit suite including AssistantStyleTest and web unit and Playwright suites including style.test.ts and style.spec.ts. Check both languages, narrow screens and large fonts. With a guest nickname set, switch to a new cloud space and check the neutral default. Verify a missing amount still needs review in brief mode and that changing tone never submits a command.

The web regression switches assistant reply language without changing the app language, hides tools, reloads, completes one half of a mixed draft and retains the other half. It checks the unit control and balance warning before confirming. It resets style, restores the sample control and checks both records. A separate synthetic cloud scenario visits two workspace IDs and confirms nickname isolation and scope-only reset.
