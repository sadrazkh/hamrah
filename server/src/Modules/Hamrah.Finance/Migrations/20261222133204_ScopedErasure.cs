using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261222133204_ScopedErasure : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            -- A transaction-private capability, never granted to the application or worker.
            CREATE TABLE finance.erasure_scope (
                xid xid8 PRIMARY KEY,
                workspace_id uuid NOT NULL
            );
            REVOKE ALL ON TABLE finance.erasure_scope FROM PUBLIC;

            CREATE FUNCTION finance.erase_workspace(p_owner uuid, p_cycle uuid, p_workspace uuid)
            RETURNS void LANGUAGE plpgsql SECURITY DEFINER
            SET search_path = pg_catalog, pg_temp AS $erase$
            BEGIN
                IF access.permit_erasure(p_owner, p_cycle, p_workspace) IS DISTINCT FROM TRUE THEN
                    RAISE EXCEPTION 'Workspace erasure was not authorized' USING ERRCODE='42501';
                END IF;

                INSERT INTO finance.erasure_scope (xid, workspace_id)
                VALUES (pg_current_xact_id(), p_workspace);

                DELETE FROM finance.saving_allocation WHERE workspace_id = p_workspace;
                DELETE FROM finance.saving_goal WHERE workspace_id = p_workspace;
                DELETE FROM finance.obligation_allocation WHERE workspace_id = p_workspace;
                DELETE FROM finance.obligation WHERE workspace_id = p_workspace;
                DELETE FROM finance.due_slot WHERE workspace_id = p_workspace;
                DELETE FROM finance.balance_policy WHERE workspace_id = p_workspace;
                DELETE FROM finance.category WHERE workspace_id = p_workspace;
                DELETE FROM finance.posting WHERE workspace_id = p_workspace;
                DELETE FROM finance.entry WHERE workspace_id = p_workspace;
                DELETE FROM finance.ledger_account WHERE workspace_id = p_workspace;

                DELETE FROM finance.erasure_scope WHERE xid = pg_current_xact_id();
            END $erase$;
            REVOKE ALL ON FUNCTION finance.erase_workspace(uuid, uuid, uuid) FROM PUBLIC;

            -- Invoker rights: only the definer executing the full erase can see its own
            -- transaction's scope. An ordinary DELETE continues to fail with SQLSTATE 23514.
            CREATE FUNCTION finance.guard_erasure() RETURNS trigger LANGUAGE plpgsql
            SET search_path = pg_catalog, pg_temp AS $guard$
            BEGIN
                IF current_user = pg_get_userbyid((
                    SELECT proowner FROM pg_proc
                    WHERE oid = 'finance.erase_workspace(uuid,uuid,uuid)'::regprocedure
                )) THEN
                    IF EXISTS (
                        SELECT 1 FROM finance.erasure_scope
                        WHERE xid = pg_current_xact_id() AND workspace_id = OLD.workspace_id
                    ) THEN
                        RETURN OLD;
                    END IF;
                END IF;
                RAISE EXCEPTION 'Immutable ledger' USING ERRCODE='23514';
            END $guard$;

            DROP TRIGGER protect_line ON finance.posting;
            DROP TRIGGER protect_entry ON finance.entry;
            CREATE TRIGGER protect_line BEFORE INSERT OR UPDATE ON finance.posting
                FOR EACH ROW EXECUTE FUNCTION finance.guard_line();
            CREATE TRIGGER protect_entry BEFORE INSERT OR UPDATE ON finance.entry
                FOR EACH ROW EXECUTE FUNCTION finance.guard_entry();
            CREATE TRIGGER protect_line_delete BEFORE DELETE ON finance.posting
                FOR EACH ROW EXECUTE FUNCTION finance.guard_erasure();
            CREATE TRIGGER protect_entry_delete BEFORE DELETE ON finance.entry
                FOR EACH ROW EXECUTE FUNCTION finance.guard_erasure();
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER protect_line_delete ON finance.posting;
            DROP TRIGGER protect_entry_delete ON finance.entry;
            DROP TRIGGER protect_line ON finance.posting;
            DROP TRIGGER protect_entry ON finance.entry;
            CREATE TRIGGER protect_line BEFORE INSERT OR UPDATE OR DELETE ON finance.posting
                FOR EACH ROW EXECUTE FUNCTION finance.guard_line();
            CREATE TRIGGER protect_entry BEFORE INSERT OR UPDATE OR DELETE ON finance.entry
                FOR EACH ROW EXECUTE FUNCTION finance.guard_entry();
            DROP FUNCTION finance.guard_erasure();
            DROP FUNCTION finance.erase_workspace(uuid, uuid, uuid);
            DROP TABLE finance.erasure_scope;
            """);
    }
}
