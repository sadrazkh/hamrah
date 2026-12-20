# D2 · Structured mixed intent extraction

## Scope and trust boundary

The connected web assistant supports one plan and one completed purchase in either order. The [provider settings and consent](83-model.md) remain unchanged. Only the authenticated suggest route calls the external model. Neither automatic capture nor approval invokes the model. The adapter sends one short message after provider disclosure and explicit permission, with a 512 token response budget. Clearing or editing the message or switching language invalidates the displayed preview and any pending disclosure.

## Provider protocol

For input "Team meeting and taxi 300 rials", the model may return the following JSON as chat completion content.

```json
[{"kind":"TASK","source":"Team meeting"},{"kind":"EXPENSE","source":"taxi 300 rials"}]
```

- Require one or two objects containing only kind and source. Each kind can appear once. Legacy bare TASK and EXPENSE labels still classify a single full message.
- Check every source against the original text in order with ordinal string comparison. Accept only supported conjunctions or punctuation between adjacent verbatim clauses. Reject omissions, edits, duplicate keys, extra properties and reordered text.
- Add a fixed localized keyword before each clause. Resolve values with the ordinary parser. Require matching proposal counts and intent order. Missing amounts or units still require review. The model cannot select record IDs, accounts or categories. It can misclassify meaning, so the user must inspect the preview.
- Preserve the existing HTTP response shape. The text contains one line per proposal. Replacing the composer is optional. Only a separate capture creates drafts. The usual per-item approvals and warnings remain required. Reject untrusted suggestions with 422 and keep the composer intact.

## Verification and rollback

Run TextModelTests in the integration project and web/tests/model.test.ts. Cases cover mixed Persian and English, missing units, tampering and one-shot consent. Synthetic fixtures do not establish accuracy on any particular provider. Disable TextModel__Enabled and restart to remove external processing. No database or sync migration.
