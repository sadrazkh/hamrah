using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Sync.Migrations;

/// <inheritdoc />
public partial class _20261218213449_Tombstones : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AlterColumn<string>(
            name: "value",
            schema: "sync",
            table: "change_payload",
            type: "jsonb",
            nullable: true,
            oldClrType: typeof(string),
            oldType: "jsonb");

        migrationBuilder.AddColumn<string>(
            name: "action",
            schema: "sync",
            table: "change_payload",
            type: "text",
            nullable: false,
            defaultValue: "upsert");

        migrationBuilder.CreateIndex(
            name: "IX_change_payload_workspace_id_target_kind_target_id",
            schema: "sync",
            table: "change_payload",
            columns: new[] { "workspace_id", "target_kind", "target_id" });

        migrationBuilder.AddCheckConstraint(
            name: "change_value",
            schema: "sync",
            table: "change_payload",
            sql: "(action='upsert' AND value IS NOT NULL) OR (action='delete' AND value IS NULL)");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$
            BEGIN
                IF EXISTS (SELECT FROM sync.change_payload WHERE action='delete') THEN
                    RAISE EXCEPTION 'Cannot downgrade while retained deletion markers exist';
                END IF;
            END $$;
            """);

        migrationBuilder.DropIndex(
            name: "IX_change_payload_workspace_id_target_kind_target_id",
            schema: "sync",
            table: "change_payload");

        migrationBuilder.DropCheckConstraint(
            name: "change_value",
            schema: "sync",
            table: "change_payload");

        migrationBuilder.DropColumn(
            name: "action",
            schema: "sync",
            table: "change_payload");

        migrationBuilder.AlterColumn<string>(
            name: "value",
            schema: "sync",
            table: "change_payload",
            type: "jsonb",
            nullable: false,
            oldClrType: typeof(string),
            oldType: "jsonb",
            oldNullable: true);
    }
}
