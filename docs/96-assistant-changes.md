# D2.1 · Review traces for edits, deletion and correction

[Persian and English traces](../tests/fixtures/cloud/assistant-changes.json) specify proposed review behavior for D2.2. The [connected assistant](46-assistant.md) retains the original creation intents and handles changes through the typed commands below. This fixture starts with synthetic resolved candidates. It exercises review, candidate selection and approval independently of text extraction. It sends no service requests.

## Review contract

- Show the kind, title and relevant day when candidates share a name. Let the user pick from the current workspace or rephrase the request. Match record IDs only to candidates actually shown. Ask only for a missing field. Preserve the other fields while resolving an ambiguous time.
- For these traces, cap review selection at two distinct items and ask the user to narrow larger selections. D2.2 enforces the same maximum. Preserve the exact IDs and versions shown at review. A changed version requires a fresh preview. No effect during capture, clarification, candidate search or preview. Require an explicit selection and confirmation before applying the proposed effect.
- A draft revision proposes ReviseDraftItem. Dismissal proposes DismissDraftItem for the chosen open draft and leaves sibling drafts and committed records intact.
- A committed task deletion proposes [TrashTask](44-planning.md). Verify the displayed task and calendar versions and calendar cancellation requirements in the runtime. Trashing a task leaves separate payments intact.
- A posted purchase amount correction proposes [CorrectEntry](43-finance.md). Preserve its effective purchase day and use the ledger correction workflow with the current chain version and effective entry ID. Display balance warnings and request confirmation through that workflow. Dismissal cannot serve as a ledger mutation.
- Multi-selection in the fixture exercises selecting two open drafts. It does not define a new wire command or transactions spanning mixed change types. Runtime transaction and replay behavior belongs to D2.2. Keep the existing [paired creation rules](82-joint.md).

## Verification and rollback

Run `python -m unittest discover -s tools/conformance -v`. The [trace checker](../tools/conformance/test_assistant_changes.py) covers exact versions, explicit selection, scoped prompting, forbidden target kinds and absence of effects before approval. These checks cover the proposed review contract. See the separate server cases below. Revert this spec and its fixture and checker together to withdraw the proposal.

## D2.2 · Connected review protocol

Check both names in supportedCommands. Keep the existing capture flow for creation. A change starts with a user picking the relevant record from their authorized view. The assistant does not infer a record identifier from free text. Hosted interpretation accepts only the existing verbatim clauses and cannot emit target commands. Never copy identifiers from a model response. The user source field describes the client flow and is not an authorization credential. The server independently checks membership, workspace, target type, version and proposal receipt. The new [OpenAPI schemas](20-openapi.json) do not change the stored draft format.

1. Choose a fresh UUID for both operationId and entityId of PreviewAssistantChanges. Set baseVersion to null. The payload below is a synthetic example. Include one or two distinct targets. Only one task trash and one financial change can appear in the same proposal.
2. Expect status preview, code assistant.review and resultIds listing the reviewed targets. A preview writes a member-scoped receipt containing the request digest and identifiers. It does not update the workspace revision, schedule, drafts or ledger. Display the authorized current values and proposed changes together. Use the ledger chain root as targetId and bind the current effective expense and chain version. Never propose a transfer or income correction here.
3. On explicit approval send ConfirmAssistantChanges with a fresh operationId, the preview ID as entityId and baseVersion "1". Copy the exact original payload into proposal, including item and nested property ordering. Set selected to one or two distinct target UUIDs from that proposal. Unselected items remain independently reviewable at their original versions. An altered proposal, missing preview or changed epoch requires another preview. Refresh stale targets instead of resubmitting a mutation.
4. A balance warning applies to the whole selected request. Acknowledge only after showing the exact warning. Repeat the approval unchanged with a fresh operation ID and its one-element warnings array. Recover a lost reply using receipt lookup or an identical retry with the original operation ID. A new approval against consumed versions is stale.

```json
{
  "source": "user",
  "items": [
    {
      "type": "TrashTask",
      "targetId": "00000000-0000-4000-8000-000000000101",
      "version": "2",
      "changes": { "calendarVersion": "5" }
    },
    {
      "type": "CorrectEntry",
      "targetId": "00000000-0000-4000-8000-000000000102",
      "version": "1",
      "changes": {
        "effectiveEntryId": "00000000-0000-4000-8000-000000000102",
        "amount": "2500000",
        "currency": "IRR"
      }
    }
  ]
}
```

Other allowed changes are ReviseDraftItem with field, mode and value, DismissDraftItem with an empty object, and CancelEntry with only effectiveEntryId. The last action reverses the latest posted expense on its effective day. CorrectEntry appends the reversal and replacement on that day. A task with active calendar blocks must be handled through the separate calendar workflow first.

[Replication](../server/src/Hamrah.Workflows/Commands/AssistantChanges.cs) holds the workspace lock across validation and execution. Preview discards tracked planning and draft changes. Finance preview checks the current expense against the authorized snapshot without posting. Measure this snapshot cost on large workspaces before rollout. The Finance owner evaluates balance policy on confirmation. Stage planning and draft edits first and execute the single ledger operation last. Rejection or warning discards pending edits. Successful trash erases assistant source text and invalidates pinned snapshots. Receipt, postings, redaction and changes share a transaction.

[PostgreSQL cases](../server/tests/Hamrah.Integration.Tests/AssistantChangeTests.cs) cover independent selection, altered payloads, model fields, stale versions, foreign targets, a mixed warning, injected failure after receipt flush, original business dates and retry. Run the integration tests with filter FullyQualifiedName~AssistantChanges and the full repository checks. Roll back by removing both names from IAssistant.Supported, which gates capability discovery and dispatch together. Keep the receipt reader and existing drafts. No schema migration or external service is needed.
