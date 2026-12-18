# Feature title

| Field | Value |
|---|---|
| Stable ID and status | Draft, accepted, implemented, verified or superseded |
| Owner and affected paths | Module, clients, write boundaries |
| Decisions and dependencies | Decision IDs, work items, prior versions |
| Acceptance cases | Existing IDs and any newly assigned IDs |

## User outcome and scope

Explain the user's action and observable result. Identify excluded behavior and what remains available offline.

## Rules and state transitions

Define preconditions, permissions, invariants, units, clock and state transitions. Use MUST for necessary behavior, SHOULD for defaults with justified exceptions and MAY for optional behavior. Mark unresolved choices explicitly.

## Contract and examples

Link the machine-readable contract. Include synthetic examples for success, validation, missing authorization, concurrent changes, cancellation and retry. Define idempotency, ownership, retention and backward compatibility.

## Acceptance and evidence

| ID | Given | When | Then | Automated check or manual evidence |
|---|---|---|---|---|
| New case | Initial state | Trigger | Observable result and stored effect | Pending |

## Delivery and rollback

Describe migrations, rollout, recovery without loss of pending local changes, observability and customer-facing documentation. Name any remaining decision and who owns it.
