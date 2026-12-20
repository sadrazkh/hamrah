# D2.1 · Review traces for edits, deletion and correction

[Persian and English traces](../tests/fixtures/cloud/assistant-changes.json) specify proposed review behavior for D2.2. The current [connected assistant](46-assistant.md) still uses its existing intent limits. This fixture starts with synthetic resolved candidates. It exercises review, candidate selection and approval independently of text extraction. It sends no service requests.

## Review contract

- Show the kind, title and relevant day when candidates share a name. Let the user pick from the current workspace or rephrase the request. Match record IDs only to candidates actually shown. Ask only for a missing field. Preserve the other fields while resolving an ambiguous time.
- For these traces, cap review selection at two distinct items and ask the user to narrow larger selections. The example limit is provisional for D2.2. Preserve the exact IDs and versions shown at review. A changed version requires a fresh preview. No effect during capture, clarification, candidate search or preview. Require an explicit selection and confirmation before applying the proposed effect.
- A draft revision proposes ReviseDraftItem. Dismissal proposes DismissDraftItem for the chosen open draft and leaves sibling drafts and committed records intact.
- A committed task deletion proposes [TrashTask](44-planning.md). Verify the displayed task and calendar versions and calendar cancellation requirements in the runtime. Trashing a task leaves separate payments intact.
- A posted purchase amount correction proposes [CorrectEntry](43-finance.md). Preserve its effective purchase day and use the ledger correction workflow with the current chain version and effective entry ID. Display balance warnings and request confirmation through that workflow. Dismissal cannot serve as a ledger mutation.
- Multi-selection in the fixture exercises selecting two open drafts. It does not define a new wire command or transactions spanning mixed change types. Runtime transaction and replay behavior belongs to D2.2. Keep the existing [paired creation rules](82-joint.md).

## Verification and rollback

Run `python -m unittest discover -s tools/conformance -v`. The [trace checker](../tools/conformance/test_assistant_changes.py) covers exact versions, explicit selection, scoped prompting, forbidden target kinds and absence of effects before approval. These checks cover the proposed review contract. Parser and server enforcement require separate tests in D2.2. Revert this spec and its fixture and checker together to withdraw the proposal.
