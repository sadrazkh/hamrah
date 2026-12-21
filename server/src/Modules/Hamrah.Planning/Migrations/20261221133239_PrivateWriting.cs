using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261221133239_PrivateWriting : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "note",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                minimum_base = table.Column<long>(type: "bigint", nullable: false),
                deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                bundle = table.Column<string>(type: "jsonb", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_note", x => new { x.workspace_id, x.id });
                table.CheckConstraint("note_lifecycle", "minimum_base BETWEEN 1 AND version AND (deleted_at IS NOT NULL OR bundle IS NOT NULL)");
            });

        migrationBuilder.CreateIndex(
            name: "IX_note_deleted_at",
            schema: "planning",
            table: "note",
            column: "deleted_at",
            filter: "deleted_at IS NOT NULL AND bundle IS NOT NULL");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "note",
            schema: "planning");
    }
}
