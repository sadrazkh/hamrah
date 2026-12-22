using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261222110525_ObligationHistory : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "obligation",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                principal_account_id = table.Column<Guid>(type: "uuid", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                amount = table.Column<long>(type: "bigint", nullable: false),
                outstanding = table.Column<long>(type: "bigint", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                state = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_obligation", x => new { x.workspace_id, x.id });
                table.CheckConstraint("obligation_valid", "version > 0 AND kind IN ('receivable','borrowing') AND amount > 0 AND outstanding BETWEEN 0 AND amount AND ((state='open' AND outstanding>0) OR (state IN ('settled','cancelled') AND outstanding=0))");
                table.ForeignKey(
                    name: "FK_obligation_ledger_account_workspace_id_principal_account_id",
                    columns: x => new { x.workspace_id, x.principal_account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "obligation_allocation",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                obligation_id = table.Column<Guid>(type: "uuid", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                entry_id = table.Column<Guid>(type: "uuid", nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                action = table.Column<string>(type: "text", nullable: false),
                method = table.Column<string>(type: "text", nullable: false),
                amount = table.Column<long>(type: "bigint", nullable: false),
                fee = table.Column<long>(type: "bigint", nullable: false),
                interest = table.Column<long>(type: "bigint", nullable: false),
                reverses_id = table.Column<Guid>(type: "uuid", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_obligation_allocation", x => new { x.workspace_id, x.id });
                table.CheckConstraint("allocation_valid", "version > 0 AND amount > 0 AND fee >= 0 AND interest >= 0 AND method IN ('cash','clearedCheck') AND ((action='reversal' AND reverses_id IS NOT NULL) OR (action IN ('lend','borrow','collect','repay') AND reverses_id IS NULL))");
                table.ForeignKey(
                    name: "FK_obligation_allocation_entry_workspace_id_entry_id",
                    columns: x => new { x.workspace_id, x.entry_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_obligation_allocation_entry_workspace_id_reverses_id",
                    columns: x => new { x.workspace_id, x.reverses_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_obligation_allocation_ledger_account_workspace_id_account_id",
                    columns: x => new { x.workspace_id, x.account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_obligation_allocation_obligation_workspace_id_obligation_id",
                    columns: x => new { x.workspace_id, x.obligation_id },
                    principalSchema: "finance",
                    principalTable: "obligation",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_obligation_workspace_id_principal_account_id",
            schema: "finance",
            table: "obligation",
            columns: new[] { "workspace_id", "principal_account_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_obligation_allocation_workspace_id_account_id",
            schema: "finance",
            table: "obligation_allocation",
            columns: new[] { "workspace_id", "account_id" });

        migrationBuilder.CreateIndex(
            name: "IX_obligation_allocation_workspace_id_entry_id",
            schema: "finance",
            table: "obligation_allocation",
            columns: new[] { "workspace_id", "entry_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_obligation_allocation_workspace_id_obligation_id_version",
            schema: "finance",
            table: "obligation_allocation",
            columns: new[] { "workspace_id", "obligation_id", "version" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_obligation_allocation_workspace_id_reverses_id",
            schema: "finance",
            table: "obligation_allocation",
            columns: new[] { "workspace_id", "reverses_id" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT FROM finance.obligation) THEN
                    RAISE EXCEPTION 'Cannot remove obligation history';
                END IF;
            END $$;
            """);

        migrationBuilder.DropTable(
            name: "obligation_allocation",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "obligation",
            schema: "finance");
    }
}
