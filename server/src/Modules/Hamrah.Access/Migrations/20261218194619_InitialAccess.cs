using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Hamrah.Access.Migrations;

/// <inheritdoc />
public partial class _20261218194619_InitialAccess : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.EnsureSchema(
            name: "access");

        migrationBuilder.CreateTable(
            name: "app_user",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                display_name = table.Column<string>(type: "text", nullable: false),
                locale = table.Column<string>(type: "text", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                closed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                user_name = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                normalized_user_name = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                email = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                normalized_email = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                email_confirmed = table.Column<bool>(type: "boolean", nullable: false),
                password_hash = table.Column<string>(type: "text", nullable: true),
                security_stamp = table.Column<string>(type: "text", nullable: false),
                concurrency_stamp = table.Column<string>(type: "text", nullable: false),
                phone_number = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                phone_number_confirmed = table.Column<bool>(type: "boolean", nullable: false),
                two_factor_enabled = table.Column<bool>(type: "boolean", nullable: false),
                lockout_end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                lockout_enabled = table.Column<bool>(type: "boolean", nullable: false),
                access_failed_count = table.Column<int>(type: "integer", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_app_user", x => x.id);
            });

        migrationBuilder.CreateTable(
            name: "workspace",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                name = table.Column<string>(type: "text", nullable: false),
                kind = table.Column<string>(type: "text", nullable: false),
                time_zone = table.Column<string>(type: "text", nullable: false),
                calendar = table.Column<string>(type: "text", nullable: false),
                display_unit = table.Column<string>(type: "text", nullable: false),
                locale = table.Column<string>(type: "text", nullable: false),
                archived_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                version = table.Column<long>(type: "bigint", nullable: false),
                updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_workspace", x => x.id);
                table.CheckConstraint("personal_workspace", "kind = 'personal' AND version > 0");
            });

        migrationBuilder.CreateTable(
            name: "device",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                platform = table.Column<string>(type: "text", nullable: false),
                label = table.Column<string>(type: "text", nullable: false),
                last_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_device", x => x.id);
                table.UniqueConstraint("AK_device_user_id_id", x => new { x.user_id, x.id });
                table.ForeignKey(
                    name: "FK_device_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "identity",
            schema: "access",
            columns: table => new
            {
                provider = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                subject = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                provider_display_name = table.Column<string>(type: "text", nullable: true),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "uuidv7()"),
                revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                verified_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_identity", x => new { x.provider, x.subject });
                table.ForeignKey(
                    name: "FK_identity_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "passkey",
            schema: "access",
            columns: table => new
            {
                credential_id = table.Column<byte[]>(type: "bytea", maxLength: 1024, nullable: false),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                Data = table.Column<string>(type: "jsonb", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_passkey", x => x.credential_id);
                table.ForeignKey(
                    name: "FK_passkey_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "user_claim",
            schema: "access",
            columns: table => new
            {
                id = table.Column<int>(type: "integer", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                claim_type = table.Column<string>(type: "text", nullable: true),
                claim_value = table.Column<string>(type: "text", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_user_claim", x => x.id);
                table.ForeignKey(
                    name: "FK_user_claim_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "user_token",
            schema: "access",
            columns: table => new
            {
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                login_provider = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                name = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                value = table.Column<string>(type: "text", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_user_token", x => new { x.user_id, x.login_provider, x.name });
                table.ForeignKey(
                    name: "FK_user_token_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "membership",
            schema: "access",
            columns: table => new
            {
                workspace_id = table.Column<Guid>(type: "uuid", nullable: false),
                id = table.Column<Guid>(type: "uuid", nullable: false),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                role = table.Column<string>(type: "text", nullable: false),
                state = table.Column<string>(type: "text", nullable: false),
                joined_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_membership", x => new { x.workspace_id, x.id });
                table.CheckConstraint("owner_only", "role = 'owner' AND ((state = 'active' AND ended_at IS NULL) OR (state = 'ended' AND ended_at IS NOT NULL))");
                table.ForeignKey(
                    name: "FK_membership_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
                table.ForeignKey(
                    name: "FK_membership_workspace_workspace_id",
                    column: x => x.workspace_id,
                    principalSchema: "access",
                    principalTable: "workspace",
                    principalColumn: "id");
            });

        migrationBuilder.CreateTable(
            name: "auth_session",
            schema: "access",
            columns: table => new
            {
                id = table.Column<Guid>(type: "uuid", nullable: false),
                user_id = table.Column<Guid>(type: "uuid", nullable: false),
                device_id = table.Column<Guid>(type: "uuid", nullable: true),
                channel = table.Column<string>(type: "text", nullable: false),
                stamp_digest = table.Column<byte[]>(type: "bytea", nullable: false),
                created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_auth_session", x => x.id);
                table.CheckConstraint("valid_session", "expires_at > created_at AND octet_length(stamp_digest) = 32");
                table.ForeignKey(
                    name: "FK_auth_session_app_user_user_id",
                    column: x => x.user_id,
                    principalSchema: "access",
                    principalTable: "app_user",
                    principalColumn: "id");
                table.ForeignKey(
                    name: "FK_auth_session_device_user_id_device_id",
                    columns: x => new { x.user_id, x.device_id },
                    principalSchema: "access",
                    principalTable: "device",
                    principalColumns: new[] { "user_id", "id" });
            });

        migrationBuilder.CreateIndex(
            name: "EmailIndex",
            schema: "access",
            table: "app_user",
            column: "normalized_email",
            unique: true,
            filter: "normalized_email IS NOT NULL");

        migrationBuilder.CreateIndex(
            name: "UserNameIndex",
            schema: "access",
            table: "app_user",
            column: "normalized_user_name",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_auth_session_expires_at",
            schema: "access",
            table: "auth_session",
            column: "expires_at");

        migrationBuilder.CreateIndex(
            name: "IX_auth_session_user_id_device_id",
            schema: "access",
            table: "auth_session",
            columns: new[] { "user_id", "device_id" });

        migrationBuilder.CreateIndex(
            name: "IX_auth_session_user_id_revoked_at",
            schema: "access",
            table: "auth_session",
            columns: new[] { "user_id", "revoked_at" });

        migrationBuilder.CreateIndex(
            name: "IX_identity_id",
            schema: "access",
            table: "identity",
            column: "id",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_identity_user_id",
            schema: "access",
            table: "identity",
            column: "user_id");

        migrationBuilder.CreateIndex(
            name: "IX_membership_user_id",
            schema: "access",
            table: "membership",
            column: "user_id");

        migrationBuilder.CreateIndex(
            name: "IX_membership_workspace_id",
            schema: "access",
            table: "membership",
            column: "workspace_id",
            unique: true,
            filter: "state = 'active' AND role = 'owner'");

        migrationBuilder.CreateIndex(
            name: "IX_membership_workspace_id_user_id",
            schema: "access",
            table: "membership",
            columns: new[] { "workspace_id", "user_id" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_passkey_user_id",
            schema: "access",
            table: "passkey",
            column: "user_id");

        migrationBuilder.CreateIndex(
            name: "IX_user_claim_user_id",
            schema: "access",
            table: "user_claim",
            column: "user_id");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "auth_session",
            schema: "access");

        migrationBuilder.DropTable(
            name: "identity",
            schema: "access");

        migrationBuilder.DropTable(
            name: "membership",
            schema: "access");

        migrationBuilder.DropTable(
            name: "passkey",
            schema: "access");

        migrationBuilder.DropTable(
            name: "user_claim",
            schema: "access");

        migrationBuilder.DropTable(
            name: "user_token",
            schema: "access");

        migrationBuilder.DropTable(
            name: "device",
            schema: "access");

        migrationBuilder.DropTable(
            name: "workspace",
            schema: "access");

        migrationBuilder.DropTable(
            name: "app_user",
            schema: "access");
    }
}
