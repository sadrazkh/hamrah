using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Sync.Migrations;

/// <inheritdoc />
public partial class _20261218205010_ReplicationLog : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddUniqueConstraint(
            name: "AK_sync_head_workspace_id",
            schema: "sync",
            table: "sync_head",
            column: "workspace_id");

        migrationBuilder.CreateTable(
            name: "device_cursor",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                member_id = table.Column<Guid>(type: "uuid", nullable: false),
                device_id = table.Column<Guid>(type: "uuid", nullable: false),
                epoch = table.Column<Guid>(type: "uuid", nullable: false),
                last_applied = table.Column<long>(type: "bigint", nullable: false),
                acknowledged_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_device_cursor", x => new { x.workspace_id, x.id });
            });

        migrationBuilder.CreateTable(
            name: "receipt",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                member_id = table.Column<Guid>(type: "uuid", nullable: false),
                digest = table.Column<string>(type: "text", nullable: false),
                result = table.Column<string>(type: "jsonb", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_receipt", x => new { x.workspace_id, x.id });
                table.ForeignKey(
                    name: "FK_receipt_sync_head_workspace_id",
                    column: x => x.workspace_id,
                    principalSchema: "sync",
                    principalTable: "sync_head",
                    principalColumn: "workspace_id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "snapshot_ticket",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                member_id = table.Column<Guid>(type: "uuid", nullable: false),
                epoch = table.Column<Guid>(type: "uuid", nullable: false),
                revision = table.Column<long>(type: "bigint", nullable: false),
                records = table.Column<string>(type: "jsonb", nullable: false),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_snapshot_ticket", x => new { x.workspace_id, x.id });
            });

        migrationBuilder.CreateTable(
            name: "change_batch",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                receipt_id = table.Column<Guid>(type: "uuid", nullable: false),
                epoch = table.Column<Guid>(type: "uuid", nullable: false),
                revision = table.Column<long>(type: "bigint", nullable: false),
                change_count = table.Column<int>(type: "integer", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_change_batch", x => new { x.workspace_id, x.id });
                table.CheckConstraint("positive_revision", "revision > 0 AND change_count > 0");
                table.ForeignKey(
                    name: "FK_change_batch_receipt_workspace_id_receipt_id",
                    columns: x => new { x.workspace_id, x.receipt_id },
                    principalSchema: "sync",
                    principalTable: "receipt",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "change_payload",
            schema: "sync",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                batch_id = table.Column<Guid>(type: "uuid", nullable: false),
                position = table.Column<int>(type: "integer", nullable: false),
                target_kind = table.Column<string>(type: "text", nullable: false),
                target_id = table.Column<Guid>(type: "uuid", nullable: false),
                target_version = table.Column<long>(type: "bigint", nullable: false),
                value = table.Column<string>(type: "jsonb", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_change_payload", x => new { x.workspace_id, x.id });
                table.ForeignKey(
                    name: "FK_change_payload_change_batch_workspace_id_batch_id",
                    columns: x => new { x.workspace_id, x.batch_id },
                    principalSchema: "sync",
                    principalTable: "change_batch",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_change_batch_workspace_id_epoch_revision",
            schema: "sync",
            table: "change_batch",
            columns: new[] { "workspace_id", "epoch", "revision" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_change_batch_workspace_id_receipt_id",
            schema: "sync",
            table: "change_batch",
            columns: new[] { "workspace_id", "receipt_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_change_payload_workspace_id_batch_id_position",
            schema: "sync",
            table: "change_payload",
            columns: new[] { "workspace_id", "batch_id", "position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_device_cursor_workspace_id_member_id_device_id_epoch",
            schema: "sync",
            table: "device_cursor",
            columns: new[] { "workspace_id", "member_id", "device_id", "epoch" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_receipt_workspace_id_operation_id",
            schema: "sync",
            table: "receipt",
            columns: new[] { "workspace_id", "operation_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_snapshot_ticket_expires_at",
            schema: "sync",
            table: "snapshot_ticket",
            column: "expires_at");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "change_payload",
            schema: "sync");

        migrationBuilder.DropTable(
            name: "device_cursor",
            schema: "sync");

        migrationBuilder.DropTable(
            name: "snapshot_ticket",
            schema: "sync");

        migrationBuilder.DropTable(
            name: "change_batch",
            schema: "sync");

        migrationBuilder.DropTable(
            name: "receipt",
            schema: "sync");

        migrationBuilder.DropUniqueConstraint(
            name: "AK_sync_head_workspace_id",
            schema: "sync",
            table: "sync_head");
    }
}
