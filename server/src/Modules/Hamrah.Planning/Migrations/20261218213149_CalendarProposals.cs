using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Planning.Migrations;

/// <inheritdoc />
public partial class _20261218213149_CalendarProposals : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "calendar_block",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                title = table.Column<string>(type: "text", nullable: false),
                time_zone = table.Column<string>(type: "text", nullable: false),
                occurrence_id = table.Column<Guid>(type: "uuid", nullable: true),
                start_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                end_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                locked = table.Column<bool>(type: "boolean", nullable: false),
                status = table.Column<string>(type: "text", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_calendar_block", x => new { x.workspace_id, x.id });
                table.CheckConstraint("block_range", "end_at > start_at AND version > 0 AND status IN ('active','cancelled')");
                table.ForeignKey(
                    name: "FK_calendar_block_occurrence_workspace_id_occurrence_id",
                    columns: x => new { x.workspace_id, x.occurrence_id },
                    principalSchema: "planning",
                    principalTable: "occurrence",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "proposal",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                base_calendar_version = table.Column<long>(type: "bigint", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                confirmed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_proposal", x => new { x.workspace_id, x.id });
                table.CheckConstraint("proposal_version", "base_calendar_version > 0 AND version > 0");
            });

        migrationBuilder.CreateTable(
            name: "proposed_move",
            schema: "planning",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                proposal_id = table.Column<Guid>(type: "uuid", nullable: false),
                block_id = table.Column<Guid>(type: "uuid", nullable: false),
                expected_version = table.Column<long>(type: "bigint", nullable: false),
                proposed_start = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                proposed_end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_proposed_move", x => new { x.workspace_id, x.id });
                table.CheckConstraint("move_range", "proposed_end > proposed_start AND expected_version > 0");
                table.ForeignKey(
                    name: "FK_proposed_move_calendar_block_workspace_id_block_id",
                    columns: x => new { x.workspace_id, x.block_id },
                    principalSchema: "planning",
                    principalTable: "calendar_block",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_proposed_move_proposal_workspace_id_proposal_id",
                    columns: x => new { x.workspace_id, x.proposal_id },
                    principalSchema: "planning",
                    principalTable: "proposal",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_calendar_block_workspace_id_occurrence_id",
            schema: "planning",
            table: "calendar_block",
            columns: new[] { "workspace_id", "occurrence_id" });

        migrationBuilder.CreateIndex(
            name: "IX_calendar_block_workspace_id_start_at_end_at",
            schema: "planning",
            table: "calendar_block",
            columns: new[] { "workspace_id", "start_at", "end_at" },
            filter: "status='active'");

        migrationBuilder.CreateIndex(
            name: "IX_proposed_move_workspace_id_block_id",
            schema: "planning",
            table: "proposed_move",
            columns: new[] { "workspace_id", "block_id" });

        migrationBuilder.CreateIndex(
            name: "IX_proposed_move_workspace_id_proposal_id_block_id",
            schema: "planning",
            table: "proposed_move",
            columns: new[] { "workspace_id", "proposal_id", "block_id" },
            unique: true);
        migrationBuilder.Sql("""
            ALTER TABLE planning.calendar_block ADD CONSTRAINT block_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            ALTER TABLE planning.proposal ADD CONSTRAINT proposal_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "proposed_move",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "calendar_block",
            schema: "planning");

        migrationBuilder.DropTable(
            name: "proposal",
            schema: "planning");
    }
}
