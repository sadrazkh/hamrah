namespace Hamrah.Finance.Migrations;

// Part of InitialLedger. Change deployed rules in a subsequent migration.
internal static class LedgerRules
{
    internal const string Install = """
        ALTER TABLE finance.ledger_account ADD CONSTRAINT account_workspace
            FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
        ALTER TABLE finance.entry ADD CONSTRAINT entry_workspace
            FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);

        CREATE FUNCTION finance.guard_line() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp AS $$
        BEGIN
            IF TG_OP <> 'INSERT' THEN
                RAISE EXCEPTION 'Immutable posting' USING ERRCODE='23514';
            END IF;
            PERFORM FROM finance.entry WHERE workspace_id=NEW.workspace_id AND id=NEW.entry_id
                AND NOT sealed FOR UPDATE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Document is not open' USING ERRCODE='23514';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER protect_line BEFORE INSERT OR UPDATE OR DELETE ON finance.posting
            FOR EACH ROW EXECUTE FUNCTION finance.guard_line();

        CREATE FUNCTION finance.guard_entry() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp AS $$
        DECLARE prior finance.entry;
        BEGIN
            IF TG_OP='INSERT' AND NOT NEW.sealed THEN RETURN NEW; END IF;
            IF TG_OP <> 'UPDATE' OR OLD.sealed OR NOT NEW.sealed
                OR (to_jsonb(OLD)-'sealed') IS DISTINCT FROM (to_jsonb(NEW)-'sealed') THEN
                RAISE EXCEPTION 'Immutable document' USING ERRCODE='23514';
            END IF;
            IF NEW.business_date <> (NEW.occurred_at AT TIME ZONE NEW.time_zone)::date OR NOT EXISTS (
                SELECT FROM finance.posting WHERE workspace_id=NEW.workspace_id AND entry_id=NEW.id
                HAVING count(*) >= 2 AND count(DISTINCT account_id) >= 2
                    AND count(*) = max(line_no) AND sum(CASE side WHEN 'debit' THEN amount_irr ELSE -amount_irr END)=0
            ) THEN RAISE EXCEPTION 'Invalid ledger closure' USING ERRCODE='23514'; END IF;

            IF NEW.reverses_id IS NOT NULL OR NEW.replaces_id IS NOT NULL THEN
                SELECT * INTO prior FROM finance.entry
                    WHERE workspace_id=NEW.workspace_id AND id=coalesce(NEW.reverses_id,NEW.replaces_id)
                    AND sealed AND kind NOT IN ('reversal','opening') FOR UPDATE;
                IF NOT FOUND OR prior.business_date <> NEW.business_date OR prior.occurred_at <> NEW.occurred_at
                    OR prior.time_zone <> NEW.time_zone THEN
                    RAISE EXCEPTION 'Invalid predecessor' USING ERRCODE='23514';
                END IF;
                IF NEW.reverses_id IS NOT NULL THEN
                    IF EXISTS (
                        SELECT FROM (SELECT * FROM finance.posting WHERE workspace_id=NEW.workspace_id
                            AND entry_id=prior.id) a
                        FULL JOIN (SELECT * FROM finance.posting WHERE workspace_id=NEW.workspace_id
                            AND entry_id=NEW.id) b USING (line_no)
                        WHERE a.account_id IS DISTINCT FROM b.account_id OR a.amount_irr <> b.amount_irr OR a.side=b.side
                    ) THEN RAISE EXCEPTION 'Inexact reversal' USING ERRCODE='23514'; END IF;
                ELSIF prior.root_entry_id <> NEW.root_entry_id OR NEW.chain_version <> prior.chain_version + 1
                    OR NEW.kind <> prior.kind OR NOT EXISTS (
                        SELECT FROM finance.entry WHERE workspace_id=NEW.workspace_id AND reverses_id=prior.id
                            AND sealed AND operation_id=NEW.operation_id
                    ) THEN RAISE EXCEPTION 'Broken chain' USING ERRCODE='23514'; END IF;
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER protect_entry BEFORE INSERT OR UPDATE OR DELETE ON finance.entry
            FOR EACH ROW EXECUTE FUNCTION finance.guard_entry();

        CREATE FUNCTION finance.require_sealed() RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp AS $$
        BEGIN
            IF NOT EXISTS (SELECT FROM finance.entry WHERE workspace_id=NEW.workspace_id AND id=NEW.id AND sealed)
            THEN RAISE EXCEPTION 'Unclosed document' USING ERRCODE='23514'; END IF;
            RETURN NULL;
        END $$;
        CREATE CONSTRAINT TRIGGER closed_at_commit AFTER INSERT ON finance.entry
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance.require_sealed();

        CREATE FUNCTION finance.post_document(document jsonb, lines jsonb) RETURNS void
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
        DECLARE header finance.entry;
        BEGIN
            header := jsonb_populate_record(NULL::finance.entry, document);
            header.sealed := false;
            header.created_at := transaction_timestamp();
            INSERT INTO finance.entry SELECT header.*;
            INSERT INTO finance.posting (workspace_id,id,entry_id,account_id,line_no,side,amount_irr,created_at)
                SELECT header.workspace_id,p.id,header.id,p.account_id,p.line_no,p.side,p.amount_irr,header.created_at
                FROM jsonb_populate_recordset(NULL::finance.posting,lines) p;
            UPDATE finance.entry SET sealed=true WHERE workspace_id=header.workspace_id AND id=header.id;
        END $$;
        REVOKE ALL ON FUNCTION finance.post_document(jsonb,jsonb) FROM PUBLIC;
        REVOKE ALL ON finance.entry,finance.posting FROM PUBLIC;
        """;
}
