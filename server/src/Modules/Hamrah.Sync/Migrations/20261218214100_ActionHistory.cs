using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Sync.Migrations;

/// <inheritdoc />
public partial class _20261218214100_ActionHistory : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "action_history",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                target_kind = table.Column<string>(type: "text", nullable: false),
                target_id = table.Column<Guid>(type: "uuid", nullable: false),
                occurred_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_action_history", x => new { x.workspace_id, x.id });
                table.ForeignKey(
                    name: "FK_action_history_sync_head_workspace_id",
                    column: x => x.workspace_id,
                    principalSchema: "sync",
                    principalTable: "sync_head",
                    principalColumn: "workspace_id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_action_history_workspace_id_operation_id_target_kind_target~",
            schema: "sync",
            table: "action_history",
            columns: new[] { "workspace_id", "operation_id", "target_kind", "target_id" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "action_history",
            schema: "sync");
    }
}
