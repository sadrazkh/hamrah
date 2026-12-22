using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261222080659_FutureSeries : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "is_moved",
            schema: "planning",
            table: "occurrence",
            type: "boolean",
            nullable: true);
        migrationBuilder.Sql("""
            UPDATE planning.occurrence AS o
            SET is_moved = o.slot_key <> to_char(o.planned_date, 'YYYY-MM-DD')
                OR o.planned_time IS DISTINCT FROM t.due_time
                OR o.time_zone IS DISTINCT FROM t.time_zone
            FROM planning.task AS t
            WHERE o.workspace_id = t.workspace_id AND o.task_id = t.id AND t.rule_id IS NOT NULL
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "is_moved",
            schema: "planning",
            table: "occurrence");
    }
}
