using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Sync.Migrations;

/// <inheritdoc />
public partial class _20261218212040_BindWarningReview : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "review_digest",
            schema: "sync",
            table: "receipt",
            type: "text",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_receipt_workspace_id_member_id_review_digest",
            schema: "sync",
            table: "receipt",
            columns: new[] { "workspace_id", "member_id", "review_digest" },
            filter: "review_digest IS NOT NULL");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_receipt_workspace_id_member_id_review_digest",
            schema: "sync",
            table: "receipt");

        migrationBuilder.DropColumn(
            name: "review_digest",
            schema: "sync",
            table: "receipt");
    }
}
