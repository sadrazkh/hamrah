using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261223222903_RefreshRetry : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "retry_digest",
            schema: "access",
            table: "auth_session",
            type: "text",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "retry_until",
            schema: "access",
            table: "auth_session",
            type: "timestamp with time zone",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "retry_digest",
            schema: "access",
            table: "auth_session");

        migrationBuilder.DropColumn(
            name: "retry_until",
            schema: "access",
            table: "auth_session");
    }
}
