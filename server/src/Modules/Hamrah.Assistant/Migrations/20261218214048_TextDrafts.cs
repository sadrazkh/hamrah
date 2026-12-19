using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Assistant.Migrations;

/// <inheritdoc />
public partial class _20261218214048_TextDrafts : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.EnsureSchema(
            name: "assistant");

        migrationBuilder.CreateTable(
            name: "conversation",
            schema: "assistant",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                channel = table.Column<string>(type: "text", nullable: false),
                locale = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_conversation", x => new { x.workspace_id, x.id });
            });

        migrationBuilder.CreateTable(
            name: "capture",
            schema: "assistant",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                client_ref = table.Column<Guid>(type: "uuid", nullable: false),
                captured_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                time_zone = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_capture", x => new { x.workspace_id, x.id });
                table.ForeignKey(
                    name: "FK_capture_conversation_workspace_id_conversation_id",
                    columns: x => new { x.workspace_id, x.conversation_id },
                    principalSchema: "assistant",
                    principalTable: "conversation",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "draft_item",
            schema: "assistant",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                capture_id = table.Column<Guid>(type: "uuid", nullable: false),
                position = table.Column<int>(type: "integer", nullable: false),
                intent = table.Column<string>(type: "text", nullable: false),
                payload = table.Column<string>(type: "jsonb", nullable: false),
                missing = table.Column<string[]>(type: "text[]", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_draft_item", x => new { x.workspace_id, x.id });
                table.CheckConstraint("draft_shape", "version > 0 AND position > 0 AND intent IN ('RecordExpense','CreateTask')\nAND state IN ('incomplete','ready','used','dismissed','erased')\nAND (state <> 'ready' OR cardinality(missing) = 0)");
                table.ForeignKey(
                    name: "FK_draft_item_capture_workspace_id_capture_id",
                    columns: x => new { x.workspace_id, x.capture_id },
                    principalSchema: "assistant",
                    principalTable: "capture",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "draft_use",
            schema: "assistant",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                item_id = table.Column<Guid>(type: "uuid", nullable: false),
                approved_version = table.Column<long>(type: "bigint", nullable: false),
                operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                result_kind = table.Column<string>(type: "text", nullable: false),
                result_id = table.Column<Guid>(type: "uuid", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_draft_use", x => new { x.workspace_id, x.id });
                table.CheckConstraint("draft_effect", "approved_version > 0 AND result_kind IN ('entry','task')");
                table.ForeignKey(
                    name: "FK_draft_use_draft_item_workspace_id_item_id",
                    columns: x => new { x.workspace_id, x.item_id },
                    principalSchema: "assistant",
                    principalTable: "draft_item",
                    principalColumns: new[] { "workspace_id", "id" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_capture_workspace_id_client_ref",
            schema: "assistant",
            table: "capture",
            columns: new[] { "workspace_id", "client_ref" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_capture_workspace_id_conversation_id",
            schema: "assistant",
            table: "capture",
            columns: new[] { "workspace_id", "conversation_id" });

        migrationBuilder.CreateIndex(
            name: "IX_draft_item_workspace_id_capture_id_position",
            schema: "assistant",
            table: "draft_item",
            columns: new[] { "workspace_id", "capture_id", "position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_draft_use_workspace_id_item_id",
            schema: "assistant",
            table: "draft_use",
            columns: new[] { "workspace_id", "item_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_draft_use_workspace_id_result_kind_result_id",
            schema: "assistant",
            table: "draft_use",
            columns: new[] { "workspace_id", "result_kind", "result_id" },
            unique: true);

        migrationBuilder.Sql("""
            ALTER TABLE assistant.conversation ADD CONSTRAINT conversation_workspace
                FOREIGN KEY (workspace_id) REFERENCES access.workspace(id);
            """);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "draft_use",
            schema: "assistant");

        migrationBuilder.DropTable(
            name: "draft_item",
            schema: "assistant");

        migrationBuilder.DropTable(
            name: "capture",
            schema: "assistant");

        migrationBuilder.DropTable(
            name: "conversation",
            schema: "assistant");
    }
}
