using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261218213439_TaskTrash : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "task_trash",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                bundle = table.Column<string>(type: "jsonb", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_task_trash", x => new { x.workspace_id, x.id });
                table.CheckConstraint("trash_version", "version > 0");
            });

        migrationBuilder.CreateIndex(
            name: "IX_task_trash_deleted_at",
            schema: "planning",
            table: "task_trash",
            column: "deleted_at",
            filter: "bundle IS NOT NULL");
        migrationBuilder.Sql("""
            ALTER TABLE planning.task_trash ADD CONSTRAINT trash_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "task_trash",
            schema: "planning");
    }
}
