# D2 · Optional text classification before cloud capture

Status · First-party web and PWA, authenticated API. No database changes. The default is off. Existing guest capture, normal cloud capture, SMS, voice and Android screens do not call a model. No free tier, provider availability or production retention policy is assumed.

## Consent and failure boundaries

1. In the cloud assistant type a short single-line message (1–220 UTF-16 units). For example use “Team meeting”. Standard capture still uses deterministic parsing. If a command is unclear, choosing external classification first requests GET /v1/assistant/suggest. Only the configured provider authority is returned, or an empty string when disabled. This step sends no command.
2. Review the provider and possible retention. One explicit click sends the visible text to POST /v1/assistant/suggest with locale, matching provider authority and allowExternalProcessing set to true. Both endpoints require an active session and share the account request limit. Cookie POSTs require antiforgery. Refusal, changed authority, disabled configuration and invalid input prevent provider calls. No background retry or persisted opt-in.
3. [TextModel](../server/src/Modules/Hamrah.Assistant/TextModel.cs) sends only the trimmed message, fixed classification instructions, model name and token limit. Never include conversation history, session credentials, balances or workspace data. A gateway may forward content to downstream providers. Require operator review of routing, retention and costs before enabling. The external request happens outside the replication transaction.
4. [Structured extraction](89-structured.md) permits one TASK and one EXPENSE. The server prefixes verbatim clauses with fixed localized keywords and validates their order and intents using the deterministic parser. It cannot accept generated amounts, identifiers, titles or commands. An incorrect classification remains possible. Ambiguous amounts still need review.
5. The result is a preview only. Replacing the composer text requires a separate click. Normal CaptureText and approval are still necessary. The classification route never writes a draft, financial entry or task. Its consent flag applies to this request only. An ordinary CaptureText does not invoke this service.
6. Disabled or changed provider returns 409. Unknown labels or conflicting parses return 422. Provider transport and malformed response errors return 503. Leave the original text available for manual correction. Third-party billing can occur even if a response is lost.

## Operator setup and rollback

Use server environment variables TextModel__Enabled=true, TextModel__Endpoint (full HTTPS chat completions URL without credentials, query or fragment), TextModel__Model and TextModel__Key (secret store). Only use a trusted destination. The adapter sends a bearer token, expects choices[0].message.content, allows one choice and limits responses to 32 KiB and eight seconds. Redirects, cookies and client request loggers are disabled. Keep request bodies out of reverse-proxy logs. Apply a provider spending cap. Set TextModel__Enabled=false and restart to disable with no migration.

## Verification

Run the [synthetic model tests](../server/tests/Hamrah.Integration.Tests/TextModelTests.cs), web build, web unit tests and conformance suite. The fake handler uses a reserved invalid destination. With a trusted staging adapter verify cancellation, one-time consent, preview rejection and an unresolved amount. Verify a changed input cannot apply a stale preview. A live paid call is outside automated acceptance.
