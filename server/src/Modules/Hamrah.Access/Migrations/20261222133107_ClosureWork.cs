using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261222133107_ClosureWork : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "owner_id",
            schema: "access",
            table: "auth_challenge",
            type: "uuid",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "closure_work",
            schema: "access",
            columns: table => new
            {
                principal_id = table.Column<Guid>(type: "uuid", nullable: false),
                cycle_id = table.Column<Guid>(type: "uuid", nullable: false),
                operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                workspaces = table.Column<Guid[]>(type: "uuid[]", nullable: false),
                transaction_id = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_closure_work", x => x.principal_id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_auth_challenge_owner_id",
            schema: "access",
            table: "auth_challenge",
            column: "owner_id");

        migrationBuilder.Sql("""
            REVOKE ALL ON access.closure_work FROM PUBLIC;
            CREATE FUNCTION access.permit_erasure(p_owner uuid, p_cycle uuid, p_workspace uuid)
            RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
                SELECT EXISTS (
                    SELECT 1 FROM access.closure_work e
                    JOIN access.app_user u ON u.id = e.principal_id
                    JOIN access.membership m ON m.user_id = u.id AND m.workspace_id = p_workspace
                    JOIN access.workspace w ON w.id = m.workspace_id
                    WHERE e.principal_id = p_owner AND e.cycle_id = p_cycle AND p_workspace = ANY(e.workspaces)
                      AND e.transaction_id = pg_current_xact_id()::text
                      AND u.state = 'closing' AND u.closure_cycle = p_cycle AND u.closed_at IS NOT NULL
                      AND w.kind = 'personal' AND m.role = 'owner' AND m.state = 'active'
                      AND NOT EXISTS (SELECT 1 FROM access.membership other
                                      WHERE other.workspace_id = p_workspace AND other.user_id <> p_owner)
                );
            $$;
            REVOKE ALL ON FUNCTION access.permit_erasure(uuid, uuid, uuid) FROM PUBLIC;
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM access.closure_work) THEN
                    RAISE EXCEPTION 'Pending erasure verification';
                END IF;
            END $$;
            DROP FUNCTION access.permit_erasure(uuid, uuid, uuid);
            """);
        migrationBuilder.DropTable(
            name: "closure_work",
            schema: "access");

        migrationBuilder.DropIndex(
            name: "IX_auth_challenge_owner_id",
            schema: "access",
            table: "auth_challenge");

        migrationBuilder.DropColumn(
            name: "owner_id",
            schema: "access",
            table: "auth_challenge");
    }
}
