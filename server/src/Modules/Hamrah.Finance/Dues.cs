using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    private static Change Project(DueSlot row) => Wire.Upsert("due_slot", row.Id, row.Version, new
    {
        row.PlanId, row.Kind, row.Title, row.DueDay, row.Number, row.Total, row.PaymentId,
        amount = row.AmountIrr.ToString(CultureInfo.InvariantCulture), currency = "IRR",
        state = row.Version == 1 ? "open" : row.PaymentId.HasValue ? "paid" : "cancelled"
    });

    private async Task<Effect> Dues(Scope scope, Command cmd, Fields fields, bool reviewed, CancellationToken ct)
    {
        var existing = await db.Dues.FindAsync([scope.WorkspaceId, cmd.EntityId], ct);
        if (cmd.Type != "SettleDue" && cmd.Warnings != null) return Invalid;
        if (cmd.Type == "ScheduleDues")
        {
            fields.Only("kind", "first", "count", "amount", "title", "missing", "currency");
            var kind = fields.Text("kind");
            var count = fields.Amount("count");
            var amount = fields.Amount();
            var title = fields.Text("title", 100);
            if (existing != null || fields.Get("currency") != "IRR" ||
                kind is not ("rent" or "check" or "installment") || count > 120 || kind == "check" && count != 1 ||
                fields.Get("missing") is not ("skip" or "last") ||
                !DateOnly.TryParseExact(fields.Get("first"), "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var first) || first.Year is < 1900 or > 2200) return Invalid;

            // Validate every date before tracking rows. Rejected commands still persist their receipt.
            List<DueSlot> rows = [];
            for (int offset = 0; rows.Count < count; offset++)
            {
                var day = first.AddMonths(offset);
                if (day.Year > 2200) return Invalid;
                if (day.Day != first.Day && fields.Get("missing") == "skip") continue;
                rows.Add(new(scope.WorkspaceId, offset == 0 ? cmd.EntityId : Guid.CreateVersion7(),
                    cmd.EntityId, kind, title, amount, day, rows.Count + 1, (int)count));
            }
            db.Dues.AddRange(rows);
            return new(rows.Select(Project).ToArray(), EntityVersion: "1");
        }

        if (existing == null) return Invalid;
        if (existing.Version != 1 || cmd.BaseVersion != "1")
            return new([], "due.changed", new("due_slot", existing.Id, existing.Version.ToString()));
        if (cmd.Type == "CancelDue")
        {
            fields.Only();
            existing.Version = 2;
            return new([Project(existing)], EntityVersion: "2");
        }

        fields.Only("accountId", "categoryId", "currency", "amount", "occurredAt", "timeZone");
        if (fields.Amount() != existing.AmountIrr || fields.Get("currency") != "IRR") return Invalid;
        var expense = cmd with
        {
            Type = "RecordExpense", BaseVersion = null, EntityId = Guid.CreateVersion7(),
            Payload = JsonSerializer.SerializeToElement(new
            {
                accountId = fields.Id("accountId"), categoryId = fields.Id("categoryId"),
                currency = "IRR", amount = fields.Get("amount"), description = existing.Title,
                occurredAt = fields.Text("occurredAt"), timeZone = fields.Text("timeZone")
            }, Wire.Options)
        };
        var posted = await Record(scope, expense, new Fields(expense.Payload), reviewed, ct);
        if (posted.Error != null || posted.Warning != null) return posted;
        existing.PaymentId = expense.EntityId;
        existing.Version = 2;
        return new([Project(existing), .. posted.Changes], EntityVersion: "2");
    }
}
