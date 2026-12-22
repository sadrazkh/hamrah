using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261222134931_TelegramEnrollment : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "bot_id",
            schema: "access",
            table: "telegram_pair",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "telegram_origin",
            schema: "access",
            table: "app_user",
            type: "boolean",
            nullable: false,
            defaultValue: false);

        migrationBuilder.CreateTable(
            name: "telegram_registration",
            schema: "access",
            columns: table => new
            {
                subject = table.Column<long>(type: "bigint", nullable: false),
                bot_id = table.Column<long>(type: "bigint", nullable: false),
                user_id = table.Column<Guid>(type: "uuid", nullable: true),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                offer_digest = table.Column<string>(type: "text", nullable: true),
                last_update = table.Column<long>(type: "bigint", nullable: false),
                accepted_digest = table.Column<string>(type: "text", nullable: true),
                accepted_update = table.Column<long>(type: "bigint", nullable: true),
                terms = table.Column<int>(type: "integer", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_telegram_registration", x => x.subject);
                table.CheckConstraint("enrollment_valid", "bot_id > 0 AND subject > 0 AND last_update > 0 AND terms > 0 AND (user_id IS NULL OR offer_digest IS NULL)");
                table.ForeignKey(
                    name: "FK_telegram_registration_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateIndex(
            name: "IX_telegram_registration_expires_at",
            schema: "access",
            table: "telegram_registration",
            column: "expires_at",
            filter: "user_id IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_telegram_registration_user_id",
            schema: "access",
            table: "telegram_registration",
            column: "user_id",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT FROM access.telegram_registration WHERE user_id IS NOT NULL)
                   OR EXISTS (SELECT FROM access.app_user WHERE telegram_origin) THEN
                    RAISE EXCEPTION 'Preserve enrolled owners and suspended reservations';
                END IF;
            END $$;
            """);
        migrationBuilder.DropTable(
            name: "telegram_registration",
            schema: "access");

        migrationBuilder.DropColumn(
            name: "bot_id",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "telegram_origin",
            schema: "access",
            table: "app_user");
    }
}
