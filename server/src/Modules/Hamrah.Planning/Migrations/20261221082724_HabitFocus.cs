using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261221082724_HabitFocus : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "focus_session",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                started_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                last_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                stopped_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                paused_milliseconds = table.Column<long>(type: "bigint", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                state = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_focus_session", x => new { x.workspace_id, x.id });
                table.CheckConstraint("focus_session_state", "version > 0 AND last_at >= started_at AND paused_milliseconds >= 0\nAND paused_milliseconds <= EXTRACT(EPOCH FROM (last_at - started_at)) * 1000\nAND ((state IN ('running','paused') AND stopped_at IS NULL)\n  OR (state = 'stopped' AND stopped_at IS NOT NULL AND stopped_at = last_at))");
            });

        migrationBuilder.CreateTable(
            name: "habit",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                rule_id = table.Column<Guid>(type: "uuid", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                mode = table.Column<string>(type: "text", nullable: false),
                target = table.Column<int>(type: "integer", nullable: false),
                time_zone = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_habit", x => new { x.workspace_id, x.id });
                table.CheckConstraint("habit_target", "target BETWEEN 1 AND 10000 AND (mode = 'counted' OR (mode = 'daily' AND target = 1))");
                table.ForeignKey(
                    name: "FK_habit_recurrence_workspace_id_rule_id",
                    columns: x => new { x.workspace_id, x.rule_id },
                    principalSchema: "planning",
                    principalTable: "recurrence",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "habit_log",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                habit_id = table.Column<Guid>(type: "uuid", nullable: false),
                local_date = table.Column<DateOnly>(type: "date", nullable: false),
                slot_key = table.Column<string>(type: "text", nullable: false),
                value = table.Column<int>(type: "integer", nullable: false),
                occurred_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_habit_log", x => new { x.workspace_id, x.id });
                table.CheckConstraint("habit_log_value", "value BETWEEN 1 AND 10000");
                table.ForeignKey(
                    name: "FK_habit_log_habit_workspace_id_habit_id",
                    columns: x => new { x.workspace_id, x.habit_id },
                    principalSchema: "planning",
                    principalTable: "habit",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_focus_session_workspace_id",
            schema: "planning",
            table: "focus_session",
            column: "workspace_id",
            unique: true,
            filter: "state IN ('running','paused')");

        migrationBuilder.Sql("""
            ALTER TABLE planning.focus_session ADD CONSTRAINT focus_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            ALTER TABLE planning.habit ADD CONSTRAINT habit_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);

        migrationBuilder.CreateIndex(
            name: "IX_habit_workspace_id_rule_id",
            schema: "planning",
            table: "habit",
            columns: new[] { "workspace_id", "rule_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_habit_log_workspace_id_habit_id_local_date_slot_key",
            schema: "planning",
            table: "habit_log",
            columns: new[] { "workspace_id", "habit_id", "local_date", "slot_key" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "focus_session",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "habit_log",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "habit",
            schema: "planning");
    }
}
