using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261219024959_GuestTransfer : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "guest_link",
            schema: "access",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                source_space_id = table.Column<Guid>(type: "uuid", nullable: false),
                source_id = table.Column<Guid>(type: "uuid", nullable: false),
                target_id = table.Column<Guid>(type: "uuid", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                version = table.Column<string>(type: "text", nullable: false),
                digest = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_guest_link", x => new { x.workspace_id, x.source_space_id, x.source_id });
                table.ForeignKey(
                    name: "FK_guest_link_workspace_workspace_id",
                    column: x => x.workspace_id,
                    principalSchema: "access",
                    principalTable: "workspace",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "guest_session",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                member_id = table.Column<Guid>(type: "uuid", nullable: false),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                review = table.Column<string>(type: "text", nullable: false),
                staging = table.Column<string>(type: "text", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_guest_session", x => x.id);
                table.CheckConstraint("guest_session_state", "state IN ('preview','approved','staged','completed','cancelled','expired') AND (state = 'staged' OR staging IS NULL)");
                table.ForeignKey(
                    name: "FK_guest_session_app_user_owner_id",
                    column: x => x.owner_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
                table.ForeignKey(
                    name: "FK_guest_session_workspace_workspace_id",
                    column: x => x.workspace_id,
                    principalSchema: "access",
                    principalTable: "workspace",
                    principalColumn: "id");
            });

        migrationBuilder.CreateIndex(
            name: "IX_guest_session_expires_at",
            schema: "access",
            table: "guest_session",
            column: "expires_at",
            filter: "state IN ('preview','approved','staged')");

        migrationBuilder.CreateIndex(
            name: "IX_guest_session_owner_id",
            schema: "access",
            table: "guest_session",
            column: "owner_id");

        migrationBuilder.CreateIndex(
            name: "IX_guest_session_workspace_id",
            schema: "access",
            table: "guest_session",
            column: "workspace_id");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "guest_link",
            schema: "access");

        migrationBuilder.DropTable(
            name: "guest_session",
            schema: "access");
    }
}
