# D2.4 · Android connected assistant review

This slice connects [typed change review](96-assistant-changes.md) and [external classification](83-model.md) to Android. The app uses existing API contracts. No schema, provider or migration changes are required.

## Separate choices

The cloud account screen is the only entry point. The composer lives in process memory keyed by origin, owner, workspace and login session. It survives ordinary backgrounding and rotation while the model lives. It is not a process-death backup. Local capture and guest records do not feed the external model.

- Opening optional classification checks CaptureText support and reads the provider authority with an authenticated GET. Neither request includes the message.
- For one visible, nonblank line of at most 220 UTF-16 units, disclose the authority and possible retention. One explicit approval permits one authenticated suggestion POST with only provider, text, locale and allowExternalProcessing. Never replay a failed POST after credential rotation. A changed authority must be rejected by the server.
- Editing, changing language, leaving the foreground or cancelling discards consent and previews. An in-flight network call may already have reached the service. Cancellation prevents applying its result and cannot recall transmitted content. Unknown, unsupported, malformed and failed responses do not replace the input.
- Display up to two suggestion lines. Replacing the text is separate from sending CaptureText, which keeps external processing off. Existing single and paired draft approvals still apply.

## Review and recovery

Pick current workspace records by label and day. Short ID suffixes distinguish similar choices. Stage at most two distinct versioned changes, with at most one task trash and one expense correction or reversal. Draft revision asks for the selected field only. Keep the original day and current effective expense ID. Require explicit amount units. A recurring task action covers the entire task.

Preview requires both change capabilities, a live session, an unchanged scope and no waiting edits. Verify the response operation, entity, version, epoch and ordered IDs. Nothing starts selected. Only explicitly checked changes are sent with the original proposal and a fresh operation ID. A changed revision invalidates the review and requires a new preview. The server independently validates targets, proposal digest and membership.

Use the existing sealed pending command and receipt reconciliation path for confirmations. A correction warning must identify the reviewed expense wallet and current policy. Show the selected summary and require another explicit approval. A lost reply triggers receipt lookup instead of a new write. The preview ID is not a ledger entry ID. Validate the returned change IDs against the selected targets, including the reversal and replacement chain for a correction. Unselected items remain available for fresh review.

## Verification and rollback

Run Android Gradle tasks :app:testDebugUnitTest and :app:lintDebug. AssistantReviewTest uses an in-memory database and fake transport. Existing ClassifierDisclosure and AssistantChangePreview tests cover transitions and selection. Check foreground cancellation, rotation and bilingual layout on a physical device separately. No production service or paid model call is required.

Disable external classification through TextModel__Enabled and restart the API. Remove the two change commands from server capability discovery to block new reviews independently. Keep receipt lookup for uncertain approvals. The older draft flow remains available without either feature.

The combined application build also exercises D8 packaging. The change picker keeps the conditional content inside its Compose key without a labeled return. Both debug packages assembled after that correction.
