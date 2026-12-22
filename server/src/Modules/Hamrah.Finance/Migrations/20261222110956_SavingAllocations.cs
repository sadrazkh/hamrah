using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261222110956_SavingAllocations : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "saving_goal",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                target_irr = table.Column<long>(type: "bigint", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_saving_goal", x => new { x.workspace_id, x.id });
                table.CheckConstraint("positive_target", "target_irr > 0 AND version > 0");
                table.ForeignKey(
                    name: "FK_saving_goal_ledger_account_workspace_id_account_id",
                    columns: x => new { x.workspace_id, x.account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "saving_allocation",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                saving_id = table.Column<Guid>(type: "uuid", nullable: false),
                posting_id = table.Column<Guid>(type: "uuid", nullable: false),
                amount_irr = table.Column<long>(type: "bigint", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_saving_allocation", x => new { x.workspace_id, x.id });
                table.CheckConstraint("signed_allocation", "amount_irr <> 0");
                table.ForeignKey(
                    name: "FK_saving_allocation_posting_workspace_id_posting_id",
                    columns: x => new { x.workspace_id, x.posting_id },
                    principalSchema: "finance",
                    principalTable: "posting",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_saving_allocation_saving_goal_workspace_id_saving_id",
                    columns: x => new { x.workspace_id, x.saving_id },
                    principalSchema: "finance",
                    principalTable: "saving_goal",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_saving_allocation_workspace_id_posting_id_saving_id",
            schema: "finance",
            table: "saving_allocation",
            columns: new[] { "workspace_id", "posting_id", "saving_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_saving_allocation_workspace_id_saving_id",
            schema: "finance",
            table: "saving_allocation",
            columns: new[] { "workspace_id", "saving_id" });

        migrationBuilder.CreateIndex(
            name: "IX_saving_goal_workspace_id_account_id",
            schema: "finance",
            table: "saving_goal",
            columns: new[] { "workspace_id", "account_id" });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT FROM finance.saving_goal) THEN
                    RAISE EXCEPTION 'Preserve saving history. Disable commands instead.';
                END IF;
            END $$;
            """);
        migrationBuilder.DropTable(
            name: "saving_allocation",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "saving_goal",
            schema: "finance");
    }
}
