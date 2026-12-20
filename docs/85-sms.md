# P02 · Manual bank message review on Android

Decision D-011. Partial coverage of AC-007 to AC-010 and AC-112. Guest-only manual clipboard intake. Standard builds have no SMS permission, inbox access, sender verification, background receiver or SMS permission prompts. See the [isolated receiver experiment](91-bank-receiver.md) for a separate opt-in debug package.

## Data flow

1. From guest expenses open Review bank SMS. Copy one debit notification and choose Paste and check. Only this action reads a single clipboard text item. [BankMessage](../android/app/src/main/kotlin/hamrah/ui/BankMessage.kt) keeps the amount in transient state. It does not save raw text, mutate the clipboard, log the message, call a model or upload the message. The system clipboard and any external keyboard or clipboard history are outside this guarantee. Clear them after use.
2. [Debit](../android/app/src/main/kotlin/hamrah/bank/Debit.kt) accepts up to 1024 UTF-16 units. Require one supported debit or purchase line, a positive whole number and explicit rial or toman unit. Convert once to integer IRR with the guest money parser. Ignore supported balance and masked account lines. Reject ambiguous, unsupported, OTP and mixed notices. Recognize well-formed credit or balance-only notices as non-debit results. The purchase review receives only debit amounts. Neither authenticity nor purchase purpose can be inferred. Even a debit could represent a transfer.
3. The displayed value uses toman when exactly divisible by ten. Review the predefined guest Bank account, amount with unit and business date in Tehran. No bank timestamp inference. Dismiss if the account is wrong. Look for an equal amount among all saved guest expenses and open expense drafts, regardless of date or wallet. This is intentionally conservative. Same purchase and Cancel discard the suggestion and leave totals unchanged. Equal amounts require separate-purchase acknowledgment before the draft action. There is no durable evidence link.
4. Draft an expense opens the existing editor with a generic title, bank wallet and Other category. The guest Room transaction stores the sanitized draft only. It preserves any unrelated composer text. Actual recording requires explicit confirmation through the normal expense flow and balance policy. A change to the guest snapshot or day invalidates the displayed review. Distinct drafts are not globally deduplicated.
5. Confirmed purchases follow the ordinary guest backup and voluntary transfer rules. No schema or network contract changes. Hide the component to roll back. Existing drafts remain editable.

## Acceptance

Run BankMessageTest in the Android unit suite. Use synthetic notices only. With connectivity disabled, test a debit of 2,500,000 IRR with a second balance line, compare with a saved purchase of 250,000 toman and dismiss. Check totals and history are unchanged. Repeat with a separate purchase, review and cancel. Check an existing manual draft survives. Verify OTP, credit and unsupported input never create a draft. Device clipboard behavior and permission-based intake are unverified.


## Synthetic classification matrix

The table counts input cases in BankMessageTest. Only outcomes in the Debit column reach purchase review. Credit and balance-only outcomes carry no amount or account identifier. Unsupported formats still produce no draft.

| Format family | Debit | Credit | Balance only | Rejected |
|---|---:|---:|---:|---:|
| Persian multiline | 2 | 1 | 1 | 6 |
| Latin compact | 2 | 2 | 2 | 7 |
| Total | 4 | 3 | 3 | 13 |

The matrix covers Persian and Latin digits, zero and multiline balances, explicit tomans and rials, unrelated or mixed transfer and OTP input, incomplete fields, missing units and duplicate or malformed balance fields. These invented templates do not qualify any actual sender or bank. The same parser is used by both packages. Reverting the added classifications and templates preserves existing sanitized drafts and ledger entries.
