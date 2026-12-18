# Double-entry ledger

**Status** — Accounting contract for all channels. The guest implementation currently supports expenses and corrections only. See [server coverage](43-finance.md) for connected postings, approvals and corrections.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Units, ownership and invariants

Store positive whole rials as checked signed 64-bit amounts. One toman equals ten rials. Never calculate with binary floating point. Use a decimal string at the network boundary and exact arithmetic for aggregate sums. A non-divisible amount must retain rial precision. Currency is IRR. Never infer scale from an ambiguous shorthand.

A ledger account belongs to one workspace and has an asset, liability, equity, income or expense class. Multiple bank cards may reference the same account. Assets and expenses increase on debit. Income, liability and equity increase on credit. Rebuild any summary from posted lines using the account's normal direction. A missing opening balance is distinct from an explicitly confirmed zero. Use a balanced opening transaction where appropriate.

Every posted entry references its command, business date, occurrence instant, zone, currency, type and optional predecessor. Require at least two strictly positive lines, correct scope and equal debit and credit totals per currency. Close the document atomically. Do not append to a closed document or mutate old lines. Drafts, SMS, voice, attached evidence, estimates and scheduled dues have no independent financial effect.

## Reference postings

Values below are **toman** for readability. Multiply by ten for persistence.

| Case | Debit | Credit | Reporting effect |
|---|---|---|---|
| 1 Coffee | Cafe expense 250,000 | Mellat 250,000 | Expense 250,000 |
| 2 Transfer | Blu 3,000,000 | Mellat 3,000,000 | No income, expense or net cash change |
| 3 Lend to Ali | Ali receivable 2,000,000 | Mellat 2,000,000 | Cash becomes a receivable |
| 4 Collect principal | Mellat 500,000 | Ali receivable 500,000 | Receivable remains 1,500,000 |
| 5 Borrow from Sara | Blu 1,000,000 | Sara liability 1,000,000 | Debt and cash increase together |
| 6 Transfer with fee | Blu 3,000,000 and fee expense 2,000 | Mellat 3,002,000 | Only the fee counts as spending |
| 7 Salary | Mellat 8,000,000 | Salary income 8,000,000 | Income 8,000,000 |
| 8 Planned repair | None | None | Estimate linked to a task |

Start cases 1–4 with Mellat 10,000,000, Blu 2,000,000 and no receivable. Expect Mellat 5,250,000, Blu 5,000,000, cash 10,250,000 and assets including receivables 11,750,000. Total spending is 250,000.

## Corrections and controls

For each source account evaluate unknown and negative balances independently. New accounts warn and require explicit acceptance. Other settings allow or block. Recheck the policy and data version in the same transaction before posting. For a correction, calculate the projected balance after reversing the previous effect. Reverse every line, then post a new balanced replacement linked to the active predecessor. Preserve original business date and actual audit time. A cancellation reverses without replacement. Never treat a transfer or principal payment as income or expense. Split fees and interest explicitly.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-045 | Replay cases 1–4. Recomputing balances from lines matches the cumulative reference. |
| AC-046 | Fail while writing the last fee line of case 6. No cash, fee or receipt remains. |
| AC-047 | Correct coffee from 250,000 to 280,000 and retry. Exactly one reversal and replacement change the total by 30,000. |
| AC-048 | Reject an imbalanced entry or an account from another workspace before commit. |
| AC-049 | Borrow as in case 5 and repay principal. No income or expense is recorded. |
| AC-050 | Ask about unscaled 250. Extract the SMS debit separately from its reported balance. |

## Related artifacts

- [07-backend.md](07-backend.md)
- [08-sync.md](08-sync.md)
- [10-customer.html](10-customer.html#money)
- [11-domain.md](11-domain.md)

## Technical references

- [www.gnucash.org — basics accounting1](https://www.gnucash.org/docs/v5/C/gnucash-guide/basics-accounting1.html)
