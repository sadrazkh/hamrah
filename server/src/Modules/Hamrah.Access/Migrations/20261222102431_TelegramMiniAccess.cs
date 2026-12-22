using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261222102431_TelegramMiniAccess : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "mini_auth_date",
            schema: "access",
            table: "telegram_pair",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "mini_digest",
            schema: "access",
            table: "telegram_pair",
            type: "text",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "mini_expires_at",
            schema: "access",
            table: "telegram_pair",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "mini_id",
            schema: "access",
            table: "telegram_pair",
            type: "uuid",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "mini_stamp",
            schema: "access",
            table: "telegram_pair",
            type: "text",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "mini_workspace",
            schema: "access",
            table: "telegram_pair",
            type: "uuid",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_telegram_pair_mini_digest",
            schema: "access",
            table: "telegram_pair",
            column: "mini_digest",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_telegram_pair_mini_digest",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_auth_date",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_digest",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_expires_at",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_id",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_stamp",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "mini_workspace",
            schema: "access",
            table: "telegram_pair");
    }
}
