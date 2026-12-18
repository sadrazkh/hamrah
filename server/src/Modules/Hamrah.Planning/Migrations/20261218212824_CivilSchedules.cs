using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261218212824_CivilSchedules : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "reminder_minutes",
            schema: "planning",
            table: "task",
            type: "integer",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "rule_id",
            schema: "planning",
            table: "task",
            type: "uuid",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "calendar_state",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                schedule_version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_calendar_state", x => new { x.workspace_id, x.id });
                table.CheckConstraint("calendar_positive", "schedule_version > 0");
            });

        migrationBuilder.CreateTable(
            name: "recurrence",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                calendar = table.Column<string>(type: "text", nullable: false),
                frequency = table.Column<string>(type: "text", nullable: false),
                interval_n = table.Column<int>(type: "integer", nullable: false),
                anchor_date = table.Column<DateOnly>(type: "date", nullable: false),
                anchor_day = table.Column<int>(type: "integer", nullable: false),
                month_policy = table.Column<string>(type: "text", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                ends_on = table.Column<DateOnly>(type: "date", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_recurrence", x => new { x.workspace_id, x.id });
                table.CheckConstraint("valid_rule", "version > 0 AND interval_n BETWEEN 1 AND 365 AND anchor_day BETWEEN 1 AND 31\nAND calendar IN ('persian','gregorian') AND frequency IN ('daily','weekly','monthly','yearly')\nAND month_policy IN ('clamp','skip') AND ends_on >= anchor_date");
            });

        migrationBuilder.CreateTable(
            name: "reminder",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                occurrence_id = table.Column<Guid>(type: "uuid", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                minutes_before = table.Column<int>(type: "integer", nullable: false),
                trigger_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_reminder", x => new { x.workspace_id, x.id });
                table.CheckConstraint("valid_reminder", "version > 0 AND minutes_before BETWEEN 0 AND 10080 AND state IN ('scheduled','cancelled')");
                table.ForeignKey(
                    name: "FK_reminder_occurrence_workspace_id_occurrence_id",
                    columns: x => new { x.workspace_id, x.occurrence_id },
                    principalSchema: "planning",
                    principalTable: "occurrence",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_task_workspace_id_rule_id",
            schema: "planning",
            table: "task",
            columns: new[] { "workspace_id", "rule_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_occurrence_workspace_id_planned_date_planned_time_id",
            schema: "planning",
            table: "occurrence",
            columns: new[] { "workspace_id", "planned_date", "planned_time", "id" });

        migrationBuilder.CreateIndex(
            name: "IX_calendar_state_workspace_id",
            schema: "planning",
            table: "calendar_state",
            column: "workspace_id",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_reminder_workspace_id_occurrence_id",
            schema: "planning",
            table: "reminder",
            columns: new[] { "workspace_id", "occurrence_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_reminder_workspace_id_trigger_at",
            schema: "planning",
            table: "reminder",
            columns: new[] { "workspace_id", "trigger_at" },
            filter: "state='scheduled'");

        migrationBuilder.AddForeignKey(
            name: "FK_task_recurrence_workspace_id_rule_id",
            schema: "planning",
            table: "task",
            columns: new[] { "workspace_id", "rule_id" },
            principalSchema: "planning",
            principalTable: "recurrence",
            principalColumns: new[] { "workspace_id", "id" },
            onDelete: ReferentialAction.Restrict);

        migrationBuilder.Sql("""
            ALTER TABLE planning.recurrence ADD CONSTRAINT rule_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            ALTER TABLE planning.calendar_state ADD CONSTRAINT calendar_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropForeignKey(
            name: "FK_task_recurrence_workspace_id_rule_id",
            schema: "planning",
            table: "task");

        migrationBuilder.DropTable(
            name: "calendar_state",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "recurrence",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "reminder",
            schema: "planning");

        migrationBuilder.DropIndex(
            name: "IX_task_workspace_id_rule_id",
            schema: "planning",
            table: "task");

        migrationBuilder.DropIndex(
            name: "IX_occurrence_workspace_id_planned_date_planned_time_id",
            schema: "planning",
            table: "occurrence");

        migrationBuilder.DropColumn(
            name: "reminder_minutes",
            schema: "planning",
            table: "task");

        migrationBuilder.DropColumn(
            name: "rule_id",
            schema: "planning",
            table: "task");
    }
}
