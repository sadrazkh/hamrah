using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261218211419_InitialLedger : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.EnsureSchema(
            name: "finance");

        migrationBuilder.CreateTable(
            name: "entry",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                ordinal = table.Column<int>(type: "integer", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                occurred_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                time_zone = table.Column<string>(type: "text", nullable: false),
                business_date = table.Column<DateOnly>(type: "date", nullable: false),
                description = table.Column<string>(type: "text", nullable: true),
                reverses_id = table.Column<Guid>(type: "uuid", nullable: true),
                replaces_id = table.Column<Guid>(type: "uuid", nullable: true),
                root_entry_id = table.Column<Guid>(type: "uuid", nullable: true),
                chain_version = table.Column<long>(type: "bigint", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                @sealed = table.Column<bool>(name: "sealed", type: "boolean", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_entry", x => new { x.workspace_id, x.id });
                table.CheckConstraint("entry_shape", "(kind = 'reversal' AND ordinal = 1 AND reverses_id IS NOT NULL AND root_entry_id IS NULL\n  AND replaces_id IS NULL AND chain_version IS NULL) OR\n(kind IN ('opening','expense','income','transfer','lend','collect','borrow','repay')\n  AND reverses_id IS NULL AND root_entry_id IS NOT NULL AND chain_version IS NOT NULL AND\n  ((ordinal = 1 AND replaces_id IS NULL AND root_entry_id = id AND chain_version = 1) OR\n   (ordinal = 2 AND replaces_id IS NOT NULL AND root_entry_id <> id AND chain_version > 1)))");
                table.ForeignKey(
                    name: "FK_entry_entry_workspace_id_replaces_id",
                    columns: x => new { x.workspace_id, x.replaces_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_entry_entry_workspace_id_reverses_id",
                    columns: x => new { x.workspace_id, x.reverses_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_entry_entry_workspace_id_root_entry_id",
                    columns: x => new { x.workspace_id, x.root_entry_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "ledger_account",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                name = table.Column<string>(type: "text", nullable: false),
                @class = table.Column<string>(name: "class", type: "text", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                currency = table.Column<string>(type: "text", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ledger_account", x => new { x.workspace_id, x.id });
                table.CheckConstraint("account_type", "currency = 'IRR' AND length(name) BETWEEN 1 AND 120 AND\n((class = 'asset' AND kind IN ('bank','cash','receivable')) OR\n(class = 'liability' AND kind = 'payable') OR (class IN ('expense','income') AND kind = 'category') OR\n(class = 'equity' AND kind = 'opening'))");
            });

        migrationBuilder.CreateTable(
            name: "balance_policy",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                opening_state = table.Column<string>(type: "text", nullable: false),
                opening_date = table.Column<DateOnly>(type: "date", nullable: true),
                opening_entry_id = table.Column<Guid>(type: "uuid", nullable: true),
                unknown_policy = table.Column<string>(type: "text", nullable: false),
                negative_policy = table.Column<string>(type: "text", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_balance_policy", x => new { x.workspace_id, x.id });
                table.CheckConstraint("valid_policy", "version > 0 AND unknown_policy IN ('allow','warn','block') AND negative_policy IN ('allow','warn','block')\nAND ((opening_state='unknown' AND opening_date IS NULL AND opening_entry_id IS NULL) OR\n     (opening_state='zero' AND opening_date IS NOT NULL AND opening_entry_id IS NULL) OR\n     (opening_state='posted' AND opening_date IS NOT NULL AND opening_entry_id IS NOT NULL))");
                table.ForeignKey(
                    name: "FK_balance_policy_entry_workspace_id_opening_entry_id",
                    columns: x => new { x.workspace_id, x.opening_entry_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_balance_policy_ledger_account_workspace_id_account_id",
                    columns: x => new { x.workspace_id, x.account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "category",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_category", x => new { x.workspace_id, x.id });
                table.ForeignKey(
                    name: "FK_category_ledger_account_workspace_id_account_id",
                    columns: x => new { x.workspace_id, x.account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "posting",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                entry_id = table.Column<Guid>(type: "uuid", nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                line_no = table.Column<int>(type: "integer", nullable: false),
                side = table.Column<string>(type: "text", nullable: false),
                amount_irr = table.Column<long>(type: "bigint", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_posting", x => new { x.workspace_id, x.id });
                table.CheckConstraint("positive_irr", "amount_irr > 0 AND line_no > 0 AND side IN ('debit','credit')");
                table.ForeignKey(
                    name: "FK_posting_entry_workspace_id_entry_id",
                    columns: x => new { x.workspace_id, x.entry_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_posting_ledger_account_workspace_id_account_id",
                    columns: x => new { x.workspace_id, x.account_id },
                    principalSchema: "finance",
                    principalTable: "ledger_account",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_balance_policy_workspace_id_account_id",
            schema: "finance",
            table: "balance_policy",
            columns: new[] { "workspace_id", "account_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_balance_policy_workspace_id_opening_entry_id",
            schema: "finance",
            table: "balance_policy",
            columns: new[] { "workspace_id", "opening_entry_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_category_workspace_id_account_id",
            schema: "finance",
            table: "category",
            columns: new[] { "workspace_id", "account_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_entry_workspace_id_business_date_occurred_at_id",
            schema: "finance",
            table: "entry",
            columns: new[] { "workspace_id", "business_date", "occurred_at", "id" },
            descending: new[] { false, true, true, true });

        migrationBuilder.CreateIndex(
            name: "IX_entry_workspace_id_operation_id_ordinal",
            schema: "finance",
            table: "entry",
            columns: new[] { "workspace_id", "operation_id", "ordinal" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_entry_workspace_id_replaces_id",
            schema: "finance",
            table: "entry",
            columns: new[] { "workspace_id", "replaces_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_entry_workspace_id_reverses_id",
            schema: "finance",
            table: "entry",
            columns: new[] { "workspace_id", "reverses_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_entry_workspace_id_root_entry_id_chain_version",
            schema: "finance",
            table: "entry",
            columns: new[] { "workspace_id", "root_entry_id", "chain_version" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ledger_account_workspace_id",
            schema: "finance",
            table: "ledger_account",
            column: "workspace_id",
            unique: true,
            filter: "kind='opening'");

        migrationBuilder.CreateIndex(
            name: "IX_posting_workspace_id_account_id_entry_id",
            schema: "finance",
            table: "posting",
            columns: new[] { "workspace_id", "account_id", "entry_id" });

        migrationBuilder.CreateIndex(
            name: "IX_posting_workspace_id_entry_id_line_no",
            schema: "finance",
            table: "posting",
            columns: new[] { "workspace_id", "entry_id", "line_no" },
            unique: true);

        migrationBuilder.Sql(LedgerRules.Install);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DROP FUNCTION finance.post_document(jsonb, jsonb)");
        migrationBuilder.DropTable(
            name: "balance_policy",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "category",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "posting",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "entry",
            schema: "finance");

        migrationBuilder.DropTable(
            name: "ledger_account",
            schema: "finance");
        migrationBuilder.Sql("DROP FUNCTION finance.guard_entry(), finance.guard_line(), finance.require_sealed()");
    }
}
