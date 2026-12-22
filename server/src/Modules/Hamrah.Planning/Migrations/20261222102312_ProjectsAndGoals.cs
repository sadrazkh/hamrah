using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261222102312_ProjectsAndGoals : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "project_id",
            schema: "planning",
            table: "task",
            type: "uuid",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "project",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                starts_on = table.Column<DateOnly>(type: "date", nullable: true),
                due_on = table.Column<DateOnly>(type: "date", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                state = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_project", x => new { x.workspace_id, x.id });
                table.CheckConstraint("project_valid", "version > 0 AND state IN ('active','archived') AND starts_on <= due_on");
            });

        migrationBuilder.CreateTable(
            name: "goal",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                project_id = table.Column<Guid>(type: "uuid", nullable: true),
                title = table.Column<string>(type: "text", nullable: false),
                source = table.Column<string>(type: "text", nullable: false),
                target = table.Column<long>(type: "bigint", nullable: false),
                unit = table.Column<string>(type: "text", nullable: false),
                due_on = table.Column<DateOnly>(type: "date", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                manual_total = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_goal", x => new { x.workspace_id, x.id });
                table.CheckConstraint("goal_valid", "version > 0 AND target > 0 AND manual_total >= 0 AND (source = 'manual' OR (source = 'finance' AND unit = 'IRR' AND manual_total = 0))");
                table.ForeignKey(
                    name: "FK_goal_project_workspace_id_project_id",
                    columns: x => new { x.workspace_id, x.project_id },
                    principalSchema: "planning",
                    principalTable: "project",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "goal_progress",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                goal_id = table.Column<Guid>(type: "uuid", nullable: false),
                goal_version = table.Column<long>(type: "bigint", nullable: false),
                delta = table.Column<long>(type: "bigint", nullable: false),
                milestone_day = table.Column<DateOnly>(type: "date", nullable: false),
                logged_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_goal_progress", x => new { x.workspace_id, x.id });
                table.CheckConstraint("progress_valid", "goal_version > 1 AND delta > 0");
                table.ForeignKey(
                    name: "FK_goal_progress_goal_workspace_id_goal_id",
                    columns: x => new { x.workspace_id, x.goal_id },
                    principalSchema: "planning",
                    principalTable: "goal",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_task_workspace_id_project_id",
            schema: "planning",
            table: "task",
            columns: new[] { "workspace_id", "project_id" });

        migrationBuilder.CreateIndex(
            name: "IX_goal_workspace_id_project_id",
            schema: "planning",
            table: "goal",
            columns: new[] { "workspace_id", "project_id" });

        migrationBuilder.CreateIndex(
            name: "IX_goal_progress_workspace_id_goal_id_goal_version",
            schema: "planning",
            table: "goal_progress",
            columns: new[] { "workspace_id", "goal_id", "goal_version" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_project_workspace_id_state_due_on",
            schema: "planning",
            table: "project",
            columns: new[] { "workspace_id", "state", "due_on" });

        migrationBuilder.Sql("""
            ALTER TABLE planning.project ADD CONSTRAINT project_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            ALTER TABLE planning.goal ADD CONSTRAINT goal_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);

        migrationBuilder.AddForeignKey(
            name: "FK_task_project_workspace_id_project_id",
            schema: "planning",
            table: "task",
            columns: new[] { "workspace_id", "project_id" },
            principalSchema: "planning",
            principalTable: "project",
            principalColumns: new[] { "workspace_id", "id" },
            onDelete: ReferentialAction.Restrict);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT FROM planning.project) OR EXISTS (SELECT FROM planning.goal) THEN
                    RAISE EXCEPTION 'Cannot drop project or goal history';
                END IF;
            END $$;
            """);

        migrationBuilder.DropForeignKey(
            name: "FK_task_project_workspace_id_project_id",
            schema: "planning",
            table: "task");

        migrationBuilder.DropTable(
            name: "goal_progress",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "goal",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "project",
            schema: "planning");

        migrationBuilder.DropIndex(
            name: "IX_task_workspace_id_project_id",
            schema: "planning",
            table: "task");

        migrationBuilder.DropColumn(
            name: "project_id",
            schema: "planning",
            table: "task");
    }
}
