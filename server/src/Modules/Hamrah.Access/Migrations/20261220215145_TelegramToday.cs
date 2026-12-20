using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261220215145_TelegramToday : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "last_message_id",
            schema: "access",
            table: "telegram_pair",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "today_enabled_at",
            schema: "access",
            table: "telegram_pair",
            type: "timestamp with time zone",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "last_message_id",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "today_enabled_at",
            schema: "access",
            table: "telegram_pair");
    }
}
