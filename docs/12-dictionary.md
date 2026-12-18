# Logical data dictionary

**Status** — Design model. Generate with `python tools/specs/dictionary.py` from the repository root.

[Logical schema](14-schema.json) · [ERD](13-erd.html) · [Physical map](31-physical-map.json) · [Owners](17-module-map.json)

This model contains 73 entities and 154 explicit relationships, including workspace roots. It combines installation and server concepts. See [delivery evidence](41-server.md) for implemented tables.

Scope foreign keys to the same workspace. Require the declared parent when a nullable reference is present. Validate polymorphic targets by kind and workspace within the command. Composite uniqueness follows database null semantics. Indexes are candidates pending query plans. Preserve exact integer money, identifiers and timestamps when mapping to local stores. Never put secrets, raw SMS or permanent public file links in flexible payloads.

## 1. Identity and workspaces

Local roots can predate cloud users. Link an identity only after proof.

### App user · `app_user`

Global server-only record · Core journey · Primary key `(id)`

Stable internal identity. Track active or closed state. A local guest requires no user row.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `display_name` | `text` | Yes | — | — | — |
| `locale` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `closed_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

### Identity · `identity`

Global server-only record · Core journey · Primary key `(id)`

Require proof of ownership and reverify before reconnecting a revoked identity.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `user_id` | `uuid` | Yes | app_user `(id)` | 1 | 0..* |
| `provider` | `text` | Yes | — | — | — |
| `subject` | `text` | Yes | — | — | — |
| `verified_at` | `timestamptz` | No | — | — | — |
| `revoked_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(provider, subject)`

Candidate indexes `(user_id)`

### Device · `device`

Global server-only record · Core journey · Primary key `(id)`

Use a separate installation record per account. Revocation cannot guarantee remote erasure of offline data.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `user_id` | `uuid` | Yes | app_user `(id)` | 1 | 0..* |
| `platform` | `text` | Yes | — | — | — |
| `label` | `text` | Yes | — | — | — |
| `last_seen_at` | `timestamptz` | No | — | — | — |
| `revoked_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Candidate indexes `(user_id, revoked_at)`

### Workspace · `workspace`

Local or connected workspace root · Core journey · Primary key `(id)`

Initially personal. Display toman by default or rial by choice. Local roots may predate login.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `name` | `text` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `calendar` | `text` | Yes | — | — | — |
| `display_unit` | `text` | Yes | — | — | — |
| `locale` | `text` | Yes | — | — | — |
| `archived_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |

### Membership · `membership`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Exactly one active owner per connected workspace in v1. Sharing is deferred.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `user_id` | `uuid` | Yes | app_user `(id)` | 1 | 0..* |
| `role` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `joined_at` | `timestamptz` | Yes | — | — | — |
| `ended_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, user_id)`

Candidate indexes `(workspace_id, state, role)`, `(user_id)`

### Preference · `preference`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Hiding a module retains all data. Move personal preferences to membership scope before sharing.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `area` | `text` | Yes | — | — | — |
| `settings` | `jsonb` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, area)`

### Local policy · `local_policy`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

One record per installation and space. Check each local consent and actual OS permission independently.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..1 |
| `id` | `uuid` | Yes | — | — | — |
| `sync_enabled` | `boolean` | Yes | — | — | — |
| `allow_cloud_voice` | `boolean` | Yes | — | — | — |
| `allow_external_text` | `boolean` | Yes | — | — | — |
| `allow_sms` | `boolean` | Yes | — | — | — |
| `changed_at` | `timestamptz` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id)`

### Import session · `import_session`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Review destination, counts and possible matches before merging.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `member_id` | `uuid` | Yes | membership `(workspace_id, id)` | 1 | 0..* |
| `source_key` | `uuid` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `preview_digest` | `text` | Yes | — | — | — |
| `confirmed_at` | `timestamptz` | No | — | — | — |
| `finished_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, source_key)`

Candidate indexes `(workspace_id, member_id, state)`

### Import item · `import_item`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Validate target kind and scope. Linking to an existing purchase must not repeat its financial effect.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `session_id` | `uuid` | Yes | import_session `(workspace_id, id)` | 1 | 0..* |
| `entity_kind` | `text` | Yes | — | — | — |
| `source_id` | `uuid` | Yes | — | — | — |
| `target_id` | `uuid` | No | — | — | — |
| `decision` | `text` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, session_id, entity_kind, source_id)`

## 2. Accounts and ledger

Reports derive from balanced posted lines. Drafts have no financial effect.

### Ledger account · `ledger_account`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Asset, liability, equity, expense or income. IRR only. Archive accounts with prior activity.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `name` | `text` | Yes | — | — | — |
| `class` | `text` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `currency` | `text` | Yes | — | — | — |
| `archived_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, class, archived_at)`

### Balance policy · `balance_policy`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Distinguish unknown opening, known zero and posted opening. Configure unknown and negative separately, default to warn.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `account_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..1 |
| `opening_state` | `text` | Yes | — | — | — |
| `opening_date` | `date` | No | — | — | — |
| `opening_entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `unknown_policy` | `text` | Yes | — | — | — |
| `negative_policy` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, account_id)`, `(workspace_id, opening_entry_id)`

### Payment method · `payment_method`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Do not store full card numbers. Multiple methods may point to one account.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `account_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..* |
| `alias` | `text` | Yes | — | — | — |
| `last_four` | `text` | No | — | — | — |
| `bank_code` | `text` | No | — | — | — |
| `archived_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, account_id)`

### Category · `category`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Acyclic tree mapped to an expense or income account used for postings.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `account_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..1 |
| `parent_id` | `uuid` | No | category `(workspace_id, id)` | 0..1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, account_id)`

Candidate indexes `(workspace_id, parent_id)`

### Entry · `entry`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Immutable after posting. A correction produces reversal and replacement atomically. Preserve business date and record edit time.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `operation_id` | `uuid` | Yes | — | — | — |
| `ordinal` | `integer` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `occurred_at` | `timestamptz` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `business_date` | `date` | Yes | — | — | — |
| `description` | `text` | No | — | — | — |
| `reverses_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `replaces_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, operation_id, ordinal)`, `(workspace_id, reverses_id)`, `(workspace_id, replaces_id)`

Candidate indexes `(workspace_id, business_date, kind)`

### Posting · `posting`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Positive integral amount and debit or credit side. Require two or more lines and exact balance.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `entry_id` | `uuid` | Yes | entry `(workspace_id, id)` | 1 | 2..* |
| `account_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..* |
| `line_no` | `integer` | Yes | — | — | — |
| `side` | `text` | Yes | — | — | — |
| `amount_irr` | `bigint` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, entry_id, line_no)`

Candidate indexes `(workspace_id, account_id, entry_id)`

### Bank hint · `bank_hint`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

Deduplicate by message identity. Amount and time alone are insufficient. Exclude raw SMS, reported balance and OTP.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `method_id` | `uuid` | No | payment_method `(workspace_id, id)` | 0..1 | 0..* |
| `fingerprint` | `text` | Yes | — | — | — |
| `amount_irr` | `bigint` | Yes | — | — | — |
| `occurred_at` | `timestamptz` | Yes | — | — | — |
| `direction` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..* |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, fingerprint)`

Candidate indexes `(workspace_id, state, occurred_at)`, `(workspace_id, method_id)`, `(workspace_id, entry_id)`

### Budget · `budget`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Half-open period. No category filter means all expenses.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `title` | `text` | Yes | — | — | — |
| `starts_on` | `date` | Yes | — | — | — |
| `ends_before` | `date` | Yes | — | — | — |
| `limit_irr` | `bigint` | Yes | — | — | — |
| `calendar` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, starts_on, ends_before)`

### Budget category · `budget_category`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Do not double count a descendant when both it and its parent belong to a budget.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `budget_id` | `uuid` | Yes | budget `(workspace_id, id)` | 1 | 0..* |
| `category_id` | `uuid` | Yes | category `(workspace_id, id)` | 1 | 0..* |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, budget_id, category_id)`

Candidate indexes `(workspace_id, category_id)`

### Saving goal · `saving_goal`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Require a positive target. Compute progress from net allocations of posted lines.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `goal_id` | `uuid` | Yes | goal `(workspace_id, id)` | 1 | 0..1 |
| `account_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..* |
| `target_irr` | `bigint` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, goal_id)`

Candidate indexes `(workspace_id, account_id)`

### Saving allocation · `saving_allocation`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Match the line's sign on the target account. The total allocation magnitude cannot exceed the posting.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `saving_id` | `uuid` | Yes | saving_goal `(workspace_id, id)` | 1 | 0..* |
| `posting_id` | `uuid` | Yes | posting `(workspace_id, id)` | 1 | 0..* |
| `amount_irr` | `bigint` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, saving_id, posting_id)`

Candidate indexes `(workspace_id, posting_id)`

## 3. Obligations and checks

An allocation links an actual payment to a due and supports partial settlement.

### Person · `person`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Names may repeat. Distinguish contacts by ID and disambiguating details.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `display_name` | `text` | Yes | — | — | — |
| `hint` | `text` | No | — | — | — |
| `archived_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, display_name)`

### Obligation · `obligation`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Require a dedicated subaccount and positive principal. No balance before activation.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `person_id` | `uuid` | Yes | person `(workspace_id, id)` | 1 | 0..* |
| `ledger_id` | `uuid` | Yes | ledger_account `(workspace_id, id)` | 1 | 0..1 |
| `opening_entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..* |
| `direction` | `text` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `principal_irr` | `bigint` | Yes | — | — | — |
| `starts_on` | `date` | Yes | — | — | — |
| `rule_id` | `uuid` | No | recurrence `(workspace_id, id)` | 0..1 | 0..* |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, ledger_id)`

Candidate indexes `(workspace_id, person_id, state)`, `(workspace_id, opening_entry_id)`, `(workspace_id, rule_id)`

### Installment · `installment`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Even a lump sum has one due. Principal totals must match the agreement.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `obligation_id` | `uuid` | Yes | obligation `(workspace_id, id)` | 1 | 0..* |
| `sequence_no` | `integer` | Yes | — | — | — |
| `due_on` | `date` | Yes | — | — | — |
| `principal_irr` | `bigint` | Yes | — | — | — |
| `fee_irr` | `bigint` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, obligation_id, sequence_no)`

Candidate indexes `(workspace_id, state, due_on)`

### Settlement · `settlement`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Separate nonnegative principal and charges. Link reversals to the original allocation and undo its effect.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `installment_id` | `uuid` | Yes | installment `(workspace_id, id)` | 1 | 0..* |
| `entry_id` | `uuid` | Yes | entry `(workspace_id, id)` | 1 | 0..* |
| `principal_irr` | `bigint` | Yes | — | — | — |
| `fee_irr` | `bigint` | Yes | — | — | — |
| `reverses_id` | `uuid` | No | settlement `(workspace_id, id)` | 0..1 | 0..1 |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, installment_id, entry_id)`, `(workspace_id, reverses_id)`

Candidate indexes `(workspace_id, entry_id)`

### Cheque · `cheque`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Issuing or receiving a check is not cash settlement. Clearing and linked installment share one posting document.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `person_id` | `uuid` | Yes | person `(workspace_id, id)` | 1 | 0..* |
| `installment_id` | `uuid` | No | installment `(workspace_id, id)` | 0..1 | 0..* |
| `direction` | `text` | Yes | — | — | — |
| `reference_hint` | `text` | Yes | — | — | — |
| `amount_irr` | `bigint` | Yes | — | — | — |
| `due_on` | `date` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `cleared_entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, cleared_entry_id)`

Candidate indexes `(workspace_id, status, due_on)`, `(workspace_id, person_id)`, `(workspace_id, installment_id)`

### Payment plan · `payment_plan`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Editable periodic bill or rent amount. Scheduling alone never creates spending.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `rule_id` | `uuid` | Yes | recurrence `(workspace_id, id)` | 1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `account_id` | `uuid` | No | ledger_account `(workspace_id, id)` | 0..1 | 0..* |
| `category_id` | `uuid` | No | category `(workspace_id, id)` | 0..1 | 0..* |
| `expected_irr` | `bigint` | No | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, rule_id)`, `(workspace_id, account_id)`, `(workspace_id, category_id)`

### Payment due · `payment_due`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Create only a reminder and draft at maturity. Require a confirmed actual payment.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `plan_id` | `uuid` | Yes | payment_plan `(workspace_id, id)` | 1 | 0..* |
| `slot_key` | `text` | Yes | — | — | — |
| `due_on` | `date` | Yes | — | — | — |
| `amount_irr` | `bigint` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, plan_id, slot_key)`, `(workspace_id, entry_id)`

Candidate indexes `(workspace_id, state, due_on)`

## 4. Tasks and calendar

Recurrence preserves the requested day. An occurrence exception is local to that occurrence.

### Recurrence · `recurrence`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Positive interval. Preserve intended day 1–31. Clamp by default or skip by schedule.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `calendar` | `text` | Yes | — | — | — |
| `frequency` | `text` | Yes | — | — | — |
| `interval_n` | `integer` | Yes | — | — | — |
| `anchor_date` | `date` | Yes | — | — | — |
| `anchor_day` | `integer` | No | — | — | — |
| `local_time` | `time` | No | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `month_policy` | `text` | Yes | — | — | — |
| `weekdays` | `jsonb` | No | — | — | — |
| `ends_on` | `date` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

### Task · `task`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Prevent subtask cycles. A clock time requires date and zone. Keep template and instance state separate.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `parent_id` | `uuid` | No | task `(workspace_id, id)` | 0..1 | 0..* |
| `project_id` | `uuid` | No | project `(workspace_id, id)` | 0..1 | 0..* |
| `rule_id` | `uuid` | No | recurrence `(workspace_id, id)` | 0..1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `priority` | `integer` | Yes | — | — | — |
| `estimate_min` | `integer` | No | — | — | — |
| `due_date` | `date` | No | — | — | — |
| `due_time` | `time` | No | — | — | — |
| `time_zone` | `text` | No | — | — | — |
| `splittable` | `boolean` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `completed_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, state, due_date)`, `(workspace_id, parent_id)`, `(workspace_id, project_id)`, `(workspace_id, rule_id)`

### Calendar state · `calendar_state`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

One scheduling version per workspace. Recheck it before applying proposals.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..1 |
| `id` | `uuid` | Yes | — | — | — |
| `schedule_version` | `bigint` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id)`

### Occurrence · `occurrence`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Use the original slot as stable key across moves. Use once for a nonrecurring task.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `task_id` | `uuid` | Yes | task `(workspace_id, id)` | 1 | 0..* |
| `slot_key` | `text` | Yes | — | — | — |
| `planned_date` | `date` | No | — | — | — |
| `planned_time` | `time` | No | — | — | — |
| `time_zone` | `text` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `completed_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, task_id, slot_key)`

Candidate indexes `(workspace_id, planned_date, state)`

### Calendar block · `calendar_block`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

End follows start. An independent appointment need not link to an occurrence.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `occurrence_id` | `uuid` | No | occurrence `(workspace_id, id)` | 0..1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `start_at` | `timestamptz` | Yes | — | — | — |
| `end_at` | `timestamptz` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `locked` | `boolean` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, start_at, end_at)`, `(workspace_id, occurrence_id)`

### Availability · `availability`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Split intervals that cross midnight.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `weekday` | `integer` | Yes | — | — | — |
| `from_time` | `time` | Yes | — | — | — |
| `to_time` | `time` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, weekday, from_time)`

### Proposal · `proposal`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Capture the domain calendar version and revalidate intervals before execution.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `base_calendar_version` | `bigint` | Yes | — | — | — |
| `from_date` | `date` | Yes | — | — | — |
| `to_date` | `date` | Yes | — | — | — |
| `unplaced_min` | `integer` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `confirmed_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, state, from_date)`

### Proposed move · `proposed_move`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Require an occurrence or block. When both are present they must identify the same task.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `proposal_id` | `uuid` | Yes | proposal `(workspace_id, id)` | 1 | 0..* |
| `occurrence_id` | `uuid` | No | occurrence `(workspace_id, id)` | 0..1 | 0..* |
| `block_id` | `uuid` | No | calendar_block `(workspace_id, id)` | 0..1 | 0..* |
| `expected_version` | `bigint` | No | — | — | — |
| `proposed_start` | `timestamptz` | No | — | — | — |
| `proposed_end` | `timestamptz` | No | — | — | — |
| `action` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, proposal_id)`, `(workspace_id, block_id)`, `(workspace_id, occurrence_id)`

### Planned cost · `planned_cost`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Task completion is independent of payment. Only posted entries count in expense reports.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `occurrence_id` | `uuid` | Yes | occurrence `(workspace_id, id)` | 1 | 0..* |
| `estimate_irr` | `bigint` | Yes | — | — | — |
| `category_id` | `uuid` | No | category `(workspace_id, id)` | 0..1 | 0..* |
| `actual_entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..1 |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, actual_entry_id)`

Candidate indexes `(workspace_id, occurrence_id)`, `(workspace_id, category_id)`

### Tag · `tag`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Normalize equivalent Arabic and Persian characters for uniqueness.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `label` | `text` | Yes | — | — | — |
| `normalized` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, normalized)`

### Task tag · `task_tag`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

A tag applies once per task.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `task_id` | `uuid` | Yes | task `(workspace_id, id)` | 1 | 0..* |
| `tag_id` | `uuid` | Yes | tag `(workspace_id, id)` | 1 | 0..* |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, task_id, tag_id)`

Candidate indexes `(workspace_id, tag_id)`

## 5. Projects, goals and journal

Visibility of a module does not determine the lifetime of its records.

### Project · `project`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

End cannot precede start. Archiving retains dependent tasks.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `title` | `text` | Yes | — | — | — |
| `starts_on` | `date` | No | — | — | — |
| `due_on` | `date` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, state, due_on)`

### Goal · `goal`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Use one progress source. Financial savings progress comes from Finance.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `project_id` | `uuid` | No | project `(workspace_id, id)` | 0..1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `metric` | `text` | Yes | — | — | — |
| `target` | `numeric(20,6)` | No | — | — | — |
| `unit` | `text` | No | — | — | — |
| `due_on` | `date` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, project_id)`, `(workspace_id, state, due_on)`

### Goal progress · `goal_progress`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Manual targets only. Do not mix explicit increments with automated completion of the same activity.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `goal_id` | `uuid` | Yes | goal `(workspace_id, id)` | 1 | 0..* |
| `delta` | `numeric(20,6)` | Yes | — | — | — |
| `logged_at` | `timestamptz` | Yes | — | — | — |
| `memo` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, goal_id, logged_at)`

### Habit · `habit`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Once-per-day or counted mode. Require a positive per-slot target.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `goal_id` | `uuid` | No | goal `(workspace_id, id)` | 0..1 | 0..* |
| `rule_id` | `uuid` | Yes | recurrence `(workspace_id, id)` | 1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `target` | `numeric(20,6)` | Yes | — | — | — |
| `unit` | `text` | Yes | — | — | — |
| `mode` | `text` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, goal_id)`, `(workspace_id, rule_id)`

### Habit log · `habit_log`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Use a fixed key for daily completion and a separate action ID for each counted event.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `habit_id` | `uuid` | Yes | habit `(workspace_id, id)` | 1 | 0..* |
| `local_date` | `date` | Yes | — | — | — |
| `slot_key` | `text` | Yes | — | — | — |
| `value` | `numeric(20,6)` | Yes | — | — | — |
| `occurred_at` | `timestamptz` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, habit_id, local_date, slot_key)`

### Focus session · `focus_session`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Active duration equals elapsed time minus pauses.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `task_id` | `uuid` | No | task `(workspace_id, id)` | 0..1 | 0..* |
| `project_id` | `uuid` | No | project `(workspace_id, id)` | 0..1 | 0..* |
| `started_at` | `timestamptz` | Yes | — | — | — |
| `stopped_at` | `timestamptz` | No | — | — | — |
| `paused_sec` | `integer` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, task_id, started_at)`, `(workspace_id, project_id, started_at)`

### Note · `note`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Include notes and journals in optional sync. Preserve conflicting text for resolution.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `project_id` | `uuid` | No | project `(workspace_id, id)` | 0..1 | 0..* |
| `kind` | `text` | Yes | — | — | — |
| `title` | `text` | No | — | — | — |
| `body` | `text` | Yes | — | — | — |
| `journal_date` | `date` | No | — | — | — |
| `mood` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, kind, journal_date)`, `(workspace_id, project_id)`

### Checklist item · `checklist_item`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Toggling a row must not rewrite sibling rows or the note body.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `note_id` | `uuid` | Yes | note `(workspace_id, id)` | 1 | 0..* |
| `label` | `text` | Yes | — | — | — |
| `position` | `integer` | Yes | — | — | — |
| `checked` | `boolean` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, note_id, position)`

### Note tag · `note_tag`

Workspace replica eligible for opt-in sync · Extended domain · Primary key `(workspace_id, id)`

Scope tags to the note workspace. Unlinking never deletes the note.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `note_id` | `uuid` | Yes | note `(workspace_id, id)` | 1 | 0..* |
| `tag_id` | `uuid` | Yes | tag `(workspace_id, id)` | 1 | 0..* |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, note_id, tag_id)`

Candidate indexes `(workspace_id, tag_id)`

## 6. Assistant and memory

One capture can yield several independent versioned items.

### Conversation · `conversation`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Bound active context separately from retained history.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `channel` | `text` | Yes | — | — | — |
| `locale` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `expires_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, channel, state)`

### Capture · `capture`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Minimize text. Keep raw SMS and audio out of replicated payloads.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `conversation_id` | `uuid` | Yes | conversation `(workspace_id, id)` | 1 | 0..* |
| `client_ref` | `uuid` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `captured_at` | `timestamptz` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `text_excerpt` | `text` | No | — | — | — |
| `expires_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, client_ref)`

Candidate indexes `(workspace_id, conversation_id, captured_at)`

### Draft item · `draft_item`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Version each row independently. Validate structured content against its item kind.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `capture_id` | `uuid` | Yes | capture `(workspace_id, id)` | 1 | 0..* |
| `position` | `integer` | Yes | — | — | — |
| `intent` | `text` | Yes | — | — | — |
| `payload` | `jsonb` | Yes | — | — | — |
| `missing` | `jsonb` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, capture_id, position)`

Candidate indexes `(workspace_id, state, updated_at)`

### Draft use · `draft_use`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Consume each item once. A combined confirmation can refer to an authorized result set.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `item_id` | `uuid` | Yes | draft_item `(workspace_id, id)` | 1 | 0..1 |
| `approved_version` | `bigint` | Yes | — | — | — |
| `operation_id` | `uuid` | Yes | — | — | — |
| `result_kind` | `text` | Yes | — | — | — |
| `result_id` | `uuid` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, item_id)`

Candidate indexes `(workspace_id, operation_id)`

### Memory rule · `memory_rule`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Validate the target kind. A correction does not establish a permanent preference without consent.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `phrase` | `text` | Yes | — | — | — |
| `normalized` | `text` | Yes | — | — | — |
| `target_account_id` | `uuid` | No | ledger_account `(workspace_id, id)` | 0..1 | 0..* |
| `target_person_id` | `uuid` | No | person `(workspace_id, id)` | 0..1 | 0..* |
| `target_category_id` | `uuid` | No | category `(workspace_id, id)` | 0..1 | 0..* |
| `settings` | `jsonb` | No | — | — | — |
| `approved_at` | `timestamptz` | Yes | — | — | — |
| `enabled` | `boolean` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id, kind, normalized)`

Candidate indexes `(workspace_id, target_account_id)`, `(workspace_id, target_person_id)`, `(workspace_id, target_category_id)`

### Assistant style · `assistant_style`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

One per workspace. Tone cannot change permission checks or calculations.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..1 |
| `id` | `uuid` | Yes | — | — | — |
| `nickname` | `text` | No | — | — | — |
| `tone` | `text` | Yes | — | — | — |
| `verbosity` | `text` | Yes | — | — | — |
| `emoji_level` | `integer` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Additional unique keys `(workspace_id)`

### Pending audio · `pending_audio`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

Queue locally only by explicit choice. Remove the recording when no longer needed.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `capture_id` | `uuid` | Yes | capture `(workspace_id, id)` | 1 | 0..1 |
| `storage_ref` | `text` | Yes | — | — | — |
| `consent_at` | `timestamptz` | Yes | — | — | — |
| `expires_at` | `timestamptz` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, capture_id)`

### Attachment · `attachment`

Workspace replica eligible for opt-in sync · Later attachments · Primary key `(workspace_id, id)`

Later phase. Define retention for the original object and extracted fields independently.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `capture_id` | `uuid` | Yes | capture `(workspace_id, id)` | 1 | 0..* |
| `entry_id` | `uuid` | No | entry `(workspace_id, id)` | 0..1 | 0..* |
| `content_type` | `text` | Yes | — | — | — |
| `object_ref` | `text` | Yes | — | — | — |
| `expires_at` | `timestamptz` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, capture_id)`, `(workspace_id, entry_id)`

## 7. Delivery and sync

Device queues, server receipts and external delivery jobs have distinct responsibilities.

### Reminder · `reminder`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

At most one target. No target means standalone. Rescheduling creates a new version.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `occurrence_id` | `uuid` | No | occurrence `(workspace_id, id)` | 0..1 | 0..* |
| `block_id` | `uuid` | No | calendar_block `(workspace_id, id)` | 0..1 | 0..* |
| `installment_id` | `uuid` | No | installment `(workspace_id, id)` | 0..1 | 0..* |
| `cheque_id` | `uuid` | No | cheque `(workspace_id, id)` | 0..1 | 0..* |
| `due_id` | `uuid` | No | payment_due `(workspace_id, id)` | 0..1 | 0..* |
| `title` | `text` | Yes | — | — | — |
| `trigger_at` | `timestamptz` | Yes | — | — | — |
| `time_zone` | `text` | Yes | — | — | — |
| `channel` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, state, trigger_at)`, `(workspace_id, occurrence_id)`, `(workspace_id, installment_id)`, `(workspace_id, block_id)`, `(workspace_id, cheque_id)`, `(workspace_id, due_id)`

### Local alarm · `local_alarm`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

Rebuild from current reminders after clock, permission or boot changes.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `reminder_id` | `uuid` | Yes | reminder `(workspace_id, id)` | 1 | 0..1 |
| `due_at` | `timestamptz` | Yes | — | — | — |
| `reminder_version` | `bigint` | Yes | — | — | — |
| `os_ref` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, reminder_id)`

Candidate indexes `(workspace_id, state, due_at)`

### Cloud job · `cloud_job`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Durable outbox. Dispatch only after the domain transaction commits.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `reminder_id` | `uuid` | No | reminder `(workspace_id, id)` | 0..1 | 0..* |
| `dedup_key` | `text` | Yes | — | — | — |
| `channel` | `text` | Yes | — | — | — |
| `scheduled_at` | `timestamptz` | Yes | — | — | — |
| `expected_version` | `bigint` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `attempts` | `integer` | Yes | — | — | — |
| `lease_until` | `timestamptz` | No | — | — | — |
| `payload_ref` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, dedup_key)`

Candidate indexes `(workspace_id, state, scheduled_at)`, `(workspace_id, reminder_id)`

### Bot update · `bot_update`

Global server-only record · Core journey · Primary key `(id)`

Inbound event deduplication and draft consumption protect different boundaries.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `bot_key` | `text` | Yes | — | — | — |
| `update_id` | `bigint` | Yes | — | — | — |
| `identity_id` | `uuid` | No | identity `(id)` | 0..1 | 0..* |
| `received_at` | `timestamptz` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `operation_id` | `uuid` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(bot_key, update_id)`

Candidate indexes `(state, received_at)`, `(identity_id)`

### Sync head · `sync_head`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

One lockable head per workspace. Rotate its epoch after restore.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..1 |
| `id` | `uuid` | Yes | — | — | — |
| `epoch` | `uuid` | Yes | — | — | — |
| `revision` | `bigint` | Yes | — | — | — |
| `min_revision` | `bigint` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id)`

### Receipt · `receipt`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Reject different content under an existing key. A durable result prevents re-execution.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `operation_id` | `uuid` | Yes | — | — | — |
| `member_id` | `uuid` | Yes | membership `(workspace_id, id)` | 1 | 0..* |
| `digest` | `text` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `result` | `jsonb` | Yes | — | — | — |
| `accepted_revision` | `bigint` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, operation_id)`

Candidate indexes `(workspace_id, member_id, created_at)`

### Change batch · `change_batch`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

One versioned batch per accepted command. Include deletion descriptors. Receipt retention is independent.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `receipt_id` | `uuid` | Yes | receipt `(workspace_id, id)` | 1 | 0..1 |
| `epoch` | `uuid` | Yes | — | — | — |
| `revision` | `bigint` | Yes | — | — | — |
| `schema_version` | `integer` | Yes | — | — | — |
| `changes` | `jsonb` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, epoch, revision)`, `(workspace_id, receipt_id)`

### Device cursor · `device_cursor`

Workspace server-only record · Core journey · Primary key `(workspace_id, id)`

Device owner must match the authorized member. Advance on durable acknowledgements.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `device_id` | `uuid` | Yes | device `(id)` | 1 | 0..* |
| `member_id` | `uuid` | Yes | membership `(workspace_id, id)` | 1 | 0..* |
| `epoch` | `uuid` | Yes | — | — | — |
| `last_applied` | `bigint` | Yes | — | — | — |
| `acknowledged_at` | `timestamptz` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, device_id)`

Candidate indexes `(device_id)`, `(workspace_id, member_id)`

### Replica state · `replica_state`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

One per local installation and space. Advance atomically with a complete page.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..1 |
| `id` | `uuid` | Yes | — | — | — |
| `epoch` | `uuid` | No | — | — | — |
| `applied_revision` | `bigint` | Yes | — | — | — |
| `schema_version` | `integer` | Yes | — | — | — |
| `last_sync_at` | `timestamptz` | No | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id)`

### Pending command · `pending_command`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

Persist before first transmission. Retain dependent commands until children are reconciled.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `operation_id` | `uuid` | Yes | — | — | — |
| `depends_on_id` | `uuid` | No | pending_command `(workspace_id, id)` | 0..1 | 0..* |
| `base_version` | `bigint` | No | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `payload` | `jsonb` | Yes | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `next_try_at` | `timestamptz` | No | — | — | — |
| `attempts` | `integer` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, operation_id)`

Candidate indexes `(workspace_id, status, next_try_at)`, `(workspace_id, depends_on_id)`

### Conflict · `conflict`

Installation-only workspace record · Core journey · Primary key `(workspace_id, id)`

Preserve competing versions until resolution. A revised decision receives a new operation ID.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `command_id` | `uuid` | Yes | pending_command `(workspace_id, id)` | 1 | 0..1 |
| `server_version` | `bigint` | No | — | — | — |
| `proposed` | `jsonb` | Yes | — | — | — |
| `current_value` | `jsonb` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `resolution_op` | `uuid` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(workspace_id, command_id)`

Candidate indexes `(workspace_id, state, created_at)`

### Action history · `action_history`

Workspace replica eligible for opt-in sync · Core journey · Primary key `(workspace_id, id)`

Validate typed targets. Undo finance via compensating commands. Omit raw source content.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `workspace_id` | `uuid` | Yes | workspace `(id)` | 1 | 0..* |
| `id` | `uuid` | Yes | — | — | — |
| `operation_id` | `uuid` | Yes | — | — | — |
| `target_kind` | `text` | Yes | — | — | — |
| `target_id` | `uuid` | Yes | — | — | — |
| `effect` | `text` | Yes | — | — | — |
| `undo_ref` | `uuid` | No | — | — | — |
| `occurred_at` | `timestamptz` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |
| `version` | `bigint` | Yes | — | — | — |
| `updated_at` | `timestamptz` | Yes | — | — | — |
| `deleted_at` | `timestamptz` | No | — | — | — |

Candidate indexes `(workspace_id, target_kind, target_id)`, `(workspace_id, operation_id)`

## 8. Subscription and entitlements

Entitlements belong to an account. Service billing stays outside its personal ledger.

### Plan · `plan`

Global server-only record · Commercial readiness · Primary key `(id)`

Version released plans. Pricing and final limits are undecided.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `code` | `text` | Yes | — | — | — |
| `edition` | `integer` | Yes | — | — | — |
| `title` | `text` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `valid_from` | `timestamptz` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(code, edition)`

### Feature · `feature`

Global server-only record · Commercial readiness · Primary key `(id)`

A user's display preference is independent of entitlement.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `code` | `text` | Yes | — | — | — |
| `title` | `text` | Yes | — | — | — |
| `unit` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(code)`

### Plan feature · `plan_feature`

Global server-only record · Commercial readiness · Primary key `(id)`

An absent limit differs from a zero limit.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `plan_id` | `uuid` | Yes | plan `(id)` | 1 | 0..* |
| `feature_id` | `uuid` | Yes | feature `(id)` | 1 | 0..* |
| `enabled` | `boolean` | Yes | — | — | — |
| `limit_value` | `bigint` | No | — | — | — |
| `window_kind` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(plan_id, feature_id)`

Candidate indexes `(feature_id)`

### Subscription · `subscription`

Global server-only record · Commercial readiness · Primary key `(id)`

Belongs to the account across all devices and Telegram. At most one effective base plan.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `user_id` | `uuid` | Yes | app_user `(id)` | 1 | 0..* |
| `plan_id` | `uuid` | Yes | plan `(id)` | 1 | 0..* |
| `starts_at` | `timestamptz` | Yes | — | — | — |
| `ends_at` | `timestamptz` | No | — | — | — |
| `status` | `text` | Yes | — | — | — |
| `provider` | `text` | Yes | — | — | — |
| `external_ref` | `text` | No | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(provider, external_ref)`

Candidate indexes `(user_id, status)`, `(plan_id)`

### Billing event · `billing_event`

Global server-only record · Commercial readiness · Primary key `(id)`

Deduplicate renewals before changing entitlements.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `subscription_id` | `uuid` | Yes | subscription `(id)` | 1 | 0..* |
| `provider` | `text` | Yes | — | — | — |
| `event_key` | `text` | Yes | — | — | — |
| `kind` | `text` | Yes | — | — | — |
| `amount_irr` | `bigint` | No | — | — | — |
| `happened_at` | `timestamptz` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(provider, event_key)`

Candidate indexes `(subscription_id, happened_at)`

### Usage event · `usage_event`

Global server-only record · Commercial readiness · Primary key `(id)`

Positive quantity. Reserve, commit or release on failure. Keep charges outside the personal ledger.

| Column | Type | Required | Referenced key | Parents | Children per parent |
|---|---|---|---|---|---|
| `id` | `uuid` | Yes | — | — | — |
| `subscription_id` | `uuid` | Yes | subscription `(id)` | 1 | 0..* |
| `feature_id` | `uuid` | Yes | feature `(id)` | 1 | 0..* |
| `operation_id` | `uuid` | Yes | — | — | — |
| `units` | `bigint` | Yes | — | — | — |
| `period_start` | `timestamptz` | Yes | — | — | — |
| `state` | `text` | Yes | — | — | — |
| `created_at` | `timestamptz` | Yes | — | — | — |

Additional unique keys `(subscription_id, feature_id, operation_id)`

Candidate indexes `(subscription_id, feature_id, period_start)`, `(feature_id)`
