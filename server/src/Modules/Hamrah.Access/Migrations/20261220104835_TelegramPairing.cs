using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261220104835_TelegramPairing : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "telegram_pair",
            schema: "access",
            columns: table => new
            {
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                session_id = table.Column<Guid>(type: "uuid", nullable: true),
                start_digest = table.Column<string>(type: "text", nullable: true),
                answer_digest = table.Column<string>(type: "text", nullable: true),
                subject = table.Column<long>(type: "bigint", nullable: true),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                linked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                attempts = table.Column<int>(type: "integer", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_telegram_pair", x => x.user_id);
                table.CheckConstraint("telegram_state", "linked_at IS NULL OR (subject IS NOT NULL AND session_id IS NULL AND start_digest IS NULL AND answer_digest IS NULL)");
                table.ForeignKey(
                    name: "FK_telegram_pair_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateIndex(
            name: "IX_telegram_pair_expires_at",
            schema: "access",
            table: "telegram_pair",
            column: "expires_at",
            filter: "linked_at IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_telegram_pair_start_digest",
            schema: "access",
            table: "telegram_pair",
            column: "start_digest",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_telegram_pair_subject",
            schema: "access",
            table: "telegram_pair",
            column: "subject",
            unique: true,
            filter: "linked_at IS NOT NULL");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "telegram_pair",
            schema: "access");
    }
}
