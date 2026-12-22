using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hamrah.Finance.Migrations;

/// <inheritdoc />
public partial class _20261222080702_DueRevisions : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint(
            name: "due_valid",
            schema: "finance",
            table: "due_slot");

        migrationBuilder.AddColumn<bool>(
            name: "cancelled",
            schema: "finance",
            table: "due_slot",
            type: "boolean",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<DateOnly>(
            name: "original_day",
            schema: "finance",
            table: "due_slot",
            type: "date",
            nullable: true);

        // A terminal v2 slot without a payment was cancelled under PaymentSlots.
        migrationBuilder.Sql("UPDATE finance.due_slot SET cancelled = true WHERE version = 2 AND payment_id IS NULL");

        migrationBuilder.AddCheckConstraint(
            name: "due_valid",
            schema: "finance",
            table: "due_slot",
            sql: "kind IN ('check','installment','rent') AND (kind <> 'check' OR total = 1)\nAND amount_irr > 0 AND number BETWEEN 1 AND total AND total BETWEEN 1 AND 120\nAND length(title) BETWEEN 1 AND 100 AND NOT (cancelled AND payment_id IS NOT NULL)\nAND ((original_day IS NULL AND version = CASE WHEN cancelled OR payment_id IS NOT NULL THEN 2 ELSE 1 END)\n    OR (original_day IS NOT NULL AND original_day < due_day\n        AND version >= CASE WHEN cancelled OR payment_id IS NOT NULL THEN 3 ELSE 2 END))");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint(
            name: "due_valid",
            schema: "finance",
            table: "due_slot");

        migrationBuilder.Sql("""
            DO $$ BEGIN
                IF EXISTS (SELECT FROM finance.due_slot WHERE original_day IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot downgrade deferred dues to PaymentSlots';
                END IF;
            END $$;
            """);

        migrationBuilder.DropColumn(
            name: "cancelled",
            schema: "finance",
            table: "due_slot");

        migrationBuilder.DropColumn(
            name: "original_day",
            schema: "finance",
            table: "due_slot");

        migrationBuilder.AddCheckConstraint(
            name: "due_valid",
            schema: "finance",
            table: "due_slot",
            sql: "kind IN ('check','installment','rent') AND (kind <> 'check' OR total = 1)\nAND amount_irr > 0 AND number BETWEEN 1 AND total AND total BETWEEN 1 AND 120\nAND length(title) BETWEEN 1 AND 100 AND version IN (1,2)\nAND (payment_id IS NULL OR version = 2)");
    }
}
