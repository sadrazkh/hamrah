using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Sync.Migrations;

/// <inheritdoc />
public partial class _20261218194623_InitialSync : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.EnsureSchema(
            name: "sync");

        migrationBuilder.CreateTable(
            name: "sync_head",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                epoch = table.Column<Guid>(type: "uuid", nullable: false),
                revision = table.Column<long>(type: "bigint", nullable: false),
                min_revision = table.Column<long>(type: "bigint", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_sync_head", x => new { x.workspace_id, x.id });
                table.CheckConstraint("revisions_valid", "min_revision >= 0 AND revision >= min_revision");
            });

        migrationBuilder.CreateIndex(
            name: "IX_sync_head_workspace_id",
            schema: "sync",
            table: "sync_head",
            column: "workspace_id",
            unique: true);

        // Cross-schema constraints are installed after the Access migration, never by model navigation.
        migrationBuilder.Sql("""
            ALTER TABLE sync.sync_head ADD CONSTRAINT head_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            CREATE FUNCTION sync.require_complete_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
            DECLARE
                target uuid;
            BEGIN
                IF TG_TABLE_NAME = 'workspace' THEN
                    target := NEW.id;
                ELSIF TG_OP = 'DELETE' THEN
                    target := OLD.workspace_id;
                ELSE
                    IF TG_OP = 'UPDATE' AND NEW.workspace_id <> OLD.workspace_id THEN
                        RAISE EXCEPTION 'Workspace cannot be reassigned' USING ERRCODE = '23514';
                    END IF;
                    target := NEW.workspace_id;
                END IF;
                IF EXISTS (SELECT FROM access.workspace WHERE id = target AND archived_at IS NULL)
                   AND (NOT EXISTS (SELECT FROM access.membership WHERE workspace_id = target
                                        AND role = 'owner' AND state = 'active')
                        OR NOT EXISTS (SELECT FROM sync.sync_head WHERE workspace_id = target))
                THEN
                    RAISE EXCEPTION 'Incomplete personal workspace' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END $$;
            CREATE CONSTRAINT TRIGGER complete_workspace AFTER INSERT OR UPDATE ON access.workspace
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sync.require_complete_workspace();
            CREATE CONSTRAINT TRIGGER complete_membership AFTER INSERT OR UPDATE OR DELETE ON access.membership
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sync.require_complete_workspace();
            CREATE CONSTRAINT TRIGGER complete_head AFTER INSERT OR UPDATE OR DELETE ON sync.sync_head
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sync.require_complete_workspace();
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER complete_workspace ON access.workspace;
            DROP TRIGGER complete_membership ON access.membership;
            DROP TRIGGER complete_head ON sync.sync_head;
            DROP FUNCTION sync.require_complete_workspace();
            """);
        migrationBuilder.DropTable(
            name: "sync_head",
            schema: "sync");
    }
}
