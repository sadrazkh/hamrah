using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261223230922_TelegramVoice : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "telegram_voice",
            schema: "access",
            columns: table => new
            {
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                day = table.Column<DateOnly>(type: "date", nullable: false),
                used = table.Column<int>(type: "integer", nullable: false),
                state = table.Column<string>(type: "text", nullable: true),
                secret_digest = table.Column<string>(type: "text", nullable: true),
                binding = table.Column<string>(type: "text", nullable: true),
                @sealed = table.Column<byte[]>(name: "sealed", type: "bytea", nullable: true),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_telegram_voice", x => x.user_id);
                table.CheckConstraint("voice_state", "used >= 0 AND (state IS NULL AND secret_digest IS NULL AND binding IS NULL AND sealed IS NULL AND expires_at IS NULL OR state IS NOT NULL AND state IN ('offered','sent','ready') AND secret_digest IS NOT NULL AND binding IS NOT NULL AND expires_at IS NOT NULL AND (state = 'sent') = (sealed IS NULL))");
                table.ForeignKey(
                    name: "FK_telegram_voice_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateIndex(
            name: "IX_telegram_voice_expires_at",
            schema: "access",
            table: "telegram_voice",
            column: "expires_at",
            filter: "expires_at IS NOT NULL");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "telegram_voice",
            schema: "access");
    }
}
