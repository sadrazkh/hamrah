using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261218204941_InitialPlanning : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.EnsureSchema(
            name: "planning");

        migrationBuilder.CreateTable(
            name: "task",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                title = table.Column<string>(type: "character varying(240)", maxLength: 240, nullable: false),
                due_date = table.Column<DateOnly>(type: "date", nullable: true),
                due_time = table.Column<TimeOnly>(type: "time without time zone", nullable: true),
                time_zone = table.Column<string>(type: "text", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                completed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_task", x => new { x.workspace_id, x.id });
                table.CheckConstraint("task_state", "version > 0 AND state IN ('open','done')");
            });

        migrationBuilder.CreateTable(
            name: "occurrence",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                task_id = table.Column<Guid>(type: "uuid", nullable: false),
                slot_key = table.Column<string>(type: "text", nullable: false),
                planned_date = table.Column<DateOnly>(type: "date", nullable: false),
                planned_time = table.Column<TimeOnly>(type: "time without time zone", nullable: true),
                time_zone = table.Column<string>(type: "text", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                completed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_occurrence", x => new { x.workspace_id, x.id });
                table.CheckConstraint("occurrence_state", "version > 0 AND state IN ('open','done')");
                table.ForeignKey(
                    name: "FK_occurrence_task_workspace_id_task_id",
                    columns: x => new { x.workspace_id, x.task_id },
                    principalSchema: "planning",
                    principalTable: "task",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.Sql("""
            ALTER TABLE planning.task ADD CONSTRAINT task_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);

        migrationBuilder.CreateIndex(
            name: "IX_occurrence_workspace_id_task_id_slot_key",
            schema: "planning",
            table: "occurrence",
            columns: new[] { "workspace_id", "task_id", "slot_key" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "occurrence",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "task",
            schema: "planning");
    }
}
