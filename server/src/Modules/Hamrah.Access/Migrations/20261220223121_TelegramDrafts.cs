using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261220223121_TelegramDrafts : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "draft_cards",
            schema: "access",
            table: "telegram_pair",
            type: "text",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "drafts_enabled_at",
            schema: "access",
            table: "telegram_pair",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.AddColumn<long>(
            name: "last_draft_message_id",
            schema: "access",
            table: "telegram_pair",
            type: "bigint",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "draft_cards",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "drafts_enabled_at",
            schema: "access",
            table: "telegram_pair");

        migrationBuilder.DropColumn(
            name: "last_draft_message_id",
            schema: "access",
            table: "telegram_pair");
    }
}
