using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261220102034_PaymentSlots : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "due_slot",
            schema: "finance",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                amount_irr = table.Column<long>(type: "bigint", nullable: false),
                due_day = table.Column<DateOnly>(type: "date", nullable: false),
                number = table.Column<int>(type: "integer", nullable: false),
                total = table.Column<int>(type: "integer", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                payment_id = table.Column<Guid>(type: "uuid", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_due_slot", x => new { x.workspace_id, x.id });
                table.CheckConstraint("due_valid", "kind IN ('check','installment','rent') AND (kind <> 'check' OR total = 1)\nAND amount_irr > 0 AND number BETWEEN 1 AND total AND total BETWEEN 1 AND 120\nAND length(title) BETWEEN 1 AND 100 AND version IN (1,2)\nAND (payment_id IS NULL OR version = 2)");
                table.ForeignKey(
                    name: "FK_due_slot_entry_workspace_id_payment_id",
                    columns: x => new { x.workspace_id, x.payment_id },
                    principalSchema: "finance",
                    principalTable: "entry",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_due_slot_workspace_id_due_day",
            schema: "finance",
            table: "due_slot",
            columns: new[] { "workspace_id", "due_day" });

        migrationBuilder.CreateIndex(
            name: "IX_due_slot_workspace_id_payment_id",
            schema: "finance",
            table: "due_slot",
            columns: new[] { "workspace_id", "payment_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_due_slot_workspace_id_plan_id_number",
            schema: "finance",
            table: "due_slot",
            columns: new[] { "workspace_id", "plan_id", "number" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "due_slot",
            schema: "finance");
    }
}
