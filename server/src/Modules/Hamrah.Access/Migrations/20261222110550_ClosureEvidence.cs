using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261222110550_ClosureEvidence : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "closure_cycle",
            schema: "access",
            table: "app_user",
            type: "uuid",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "evidence_operation",
            schema: "access",
            table: "app_user",
            type: "uuid",
            nullable: true);

        migrationBuilder.AddColumn<long>(
            name: "revocation_epoch",
            schema: "access",
            table: "app_user",
            type: "bigint",
            nullable: false,
            defaultValue: 0L);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "closure_cycle",
            schema: "access",
            table: "app_user");

        migrationBuilder.DropColumn(
            name: "evidence_operation",
            schema: "access",
            table: "app_user");

        migrationBuilder.DropColumn(
            name: "revocation_epoch",
            schema: "access",
            table: "app_user");
    }
}
