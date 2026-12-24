-- Privileges of the role the running host connects with. This is the only maintained list.
--
-- Run it as the owner of the database after every "dotnet Hamrah.Host.dll migrate" and before the
-- new host takes traffic. It is idempotent and first removes every earlier privilege in the five
-- schemas. Replace hamrah_runtime throughout when the role has another name. The role must exist.
-- It must not be a superuser, own anything here or belong to a role that does.
--
-- To extend it, add one line per table under its module with the least the host needs. The server
-- suite runs through these grants. It also fails for any table that is neither granted here nor
-- listed as private in DeploymentTests.

BEGIN;

DO $$ BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO hamrah_runtime', current_database());
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA access, planning, finance, assistant, sync FROM hamrah_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA access, planning, finance, assistant, sync FROM hamrah_runtime;
REVOKE ALL ON SCHEMA access, planning, finance, assistant, sync FROM hamrah_runtime;
GRANT USAGE ON SCHEMA access, planning, finance, assistant, sync TO hamrah_runtime;

-- Readiness compares the applied migrations with the build.
GRANT SELECT ON access.__ef_migrations_history TO hamrah_runtime;
GRANT SELECT ON planning.__ef_migrations_history TO hamrah_runtime;
GRANT SELECT ON finance.__ef_migrations_history TO hamrah_runtime;
GRANT SELECT ON assistant.__ef_migrations_history TO hamrah_runtime;
GRANT SELECT ON sync.__ef_migrations_history TO hamrah_runtime;

-- Access. Accounts and workspaces are never deleted here. Expired proofs, sessions and links are.
GRANT SELECT, INSERT, UPDATE         ON access.app_user TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.auth_challenge TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.auth_session TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.device TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.refresh_grant TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.telegram_pair TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.telegram_registration TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON access.telegram_voice TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON access.guest_session TO hamrah_runtime;
GRANT SELECT, INSERT                 ON access.guest_link TO hamrah_runtime;
-- Authorization locks both rows with FOR SHARE, which PostgreSQL allows only with UPDATE on a column.
GRANT SELECT, INSERT, UPDATE (created_at) ON access.membership TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (updated_at) ON access.workspace TO hamrah_runtime;

-- Planning
GRANT SELECT, INSERT, UPDATE, DELETE ON planning.task TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON planning.occurrence TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON planning.recurrence TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON planning.reminder TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON planning.task_trash TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.calendar_block TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.calendar_state TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.focus_session TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.goal TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.note TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.project TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE         ON planning.proposal TO hamrah_runtime;
GRANT SELECT, INSERT                 ON planning.goal_progress TO hamrah_runtime;
GRANT SELECT, INSERT                 ON planning.habit TO hamrah_runtime;
GRANT SELECT, INSERT                 ON planning.habit_log TO hamrah_runtime;
GRANT SELECT, INSERT                 ON planning.proposed_move TO hamrah_runtime;

-- Finance. Entries and postings are written only by the definer function, never directly.
GRANT SELECT ON finance.entry TO hamrah_runtime;
GRANT SELECT ON finance.posting TO hamrah_runtime;
GRANT EXECUTE ON FUNCTION finance.post_document(jsonb, jsonb) TO hamrah_runtime;
GRANT SELECT, INSERT         ON finance.ledger_account TO hamrah_runtime;
GRANT SELECT, INSERT         ON finance.category TO hamrah_runtime;
GRANT SELECT, INSERT         ON finance.obligation_allocation TO hamrah_runtime;
GRANT SELECT, INSERT         ON finance.saving_allocation TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE ON finance.balance_policy TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version, payment_id, cancelled, due_day, original_day) ON finance.due_slot TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version, outstanding, state) ON finance.obligation TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version) ON finance.saving_goal TO hamrah_runtime;

-- Assistant
GRANT SELECT, INSERT         ON assistant.conversation TO hamrah_runtime;
GRANT SELECT, INSERT         ON assistant.capture TO hamrah_runtime;
GRANT SELECT, INSERT         ON assistant.draft_use TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE ON assistant.draft_item TO hamrah_runtime;

-- Sync. Receipts and history are append-only. Payloads change only to redact deleted content.
GRANT SELECT, INSERT         ON sync.receipt TO hamrah_runtime;
GRANT SELECT, INSERT         ON sync.action_history TO hamrah_runtime;
GRANT SELECT, INSERT, DELETE ON sync.change_batch TO hamrah_runtime;
GRANT SELECT, INSERT, DELETE ON sync.snapshot_ticket TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (action, value) ON sync.change_payload TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (last_applied, acknowledged_at) ON sync.device_cursor TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (revision, min_revision) ON sync.sync_head TO hamrah_runtime;

-- Deliberately private. access.closure_work, finance.erasure_scope, access.permit_erasure and
-- finance.erase_workspace belong to the isolated erasure worker. access.identity, access.passkey,
-- access.user_claim and access.user_token have no shipped feature yet.

COMMIT;
