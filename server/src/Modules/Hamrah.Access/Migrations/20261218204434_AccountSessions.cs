using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261218204434_AccountSessions : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "access_until",
            schema: "access",
            table: "auth_session",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "digest",
            schema: "access",
            table: "auth_session",
            type: "text",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "idle_until",
            schema: "access",
            table: "auth_session",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "auth_challenge",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                purpose = table.Column<string>(type: "text", nullable: false),
                binding_digest = table.Column<string>(type: "text", nullable: false),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                used_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_auth_challenge", x => x.id);
            });

        migrationBuilder.CreateTable(
            name: "refresh_grant",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                session_id = table.Column<Guid>(type: "uuid", nullable: false),
                digest = table.Column<string>(type: "text", nullable: false),
                issued_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                used_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_refresh_grant", x => x.id);
                table.ForeignKey(
                    name: "FK_refresh_grant_auth_session_session_id",
                    column: x => x.session_id,
                    principalSchema: "access",
                    principalTable: "auth_session",
                    principalColumn: "id");
            });

        migrationBuilder.CreateIndex(
            name: "IX_auth_session_digest",
            schema: "access",
            table: "auth_session",
            column: "digest",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_auth_challenge_binding_digest",
            schema: "access",
            table: "auth_challenge",
            column: "binding_digest",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_auth_challenge_expires_at",
            schema: "access",
            table: "auth_challenge",
            column: "expires_at");

        migrationBuilder.CreateIndex(
            name: "IX_refresh_grant_digest",
            schema: "access",
            table: "refresh_grant",
            column: "digest",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_refresh_grant_session_id",
            schema: "access",
            table: "refresh_grant",
            column: "session_id");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "auth_challenge",
            schema: "access");

        migrationBuilder.DropTable(
            name: "refresh_grant",
            schema: "access");

        migrationBuilder.DropIndex(
            name: "IX_auth_session_digest",
            schema: "access",
            table: "auth_session");

        migrationBuilder.DropColumn(
            name: "access_until",
            schema: "access",
            table: "auth_session");

        migrationBuilder.DropColumn(
            name: "digest",
            schema: "access",
            table: "auth_session");

        migrationBuilder.DropColumn(
            name: "idle_until",
            schema: "access",
            table: "auth_session");
    }
}
