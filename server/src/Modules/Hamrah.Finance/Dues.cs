using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    private static Change Project(DueSlot row) => Wire.Upsert("due_slot", row.Id, row.Version, new
    {
        row.PlanId, row.Kind, row.Title, row.DueDay, row.OriginalDay, row.Number, row.Total, row.PaymentId,
        amount = row.AmountIrr.ToString(CultureInfo.InvariantCulture), currency = "IRR",
        state = row.Cancelled ? "cancelled" : row.PaymentId.HasValue ? "paid" : "open"
    });

    private async Task<Effect> Dues(Scope scope, Command cmd, Fields fields, bool reviewed, CancellationToken ct)
    {
        var existing = await db.Dues.FindAsync([scope.WorkspaceId, cmd.EntityId], ct);
        if (cmd.Type != "SettleDue" && cmd.Warnings != null) return Invalid;
        if (cmd.Type == "ScheduleDues")
        {
            fields.Only("kind", "first", "count", "amount", "title", "missing", "currency", "calendar");
            var kind = fields.Text("kind");
            var count = fields.Amount("count");
            var amount = fields.Amount();
            var title = fields.Text("title", 100);
            if (existing != null || await db.Dues.AnyAsync(x => x.WorkspaceId == scope.WorkspaceId && x.PlanId == cmd.EntityId, ct) ||
                fields.Get("currency") != "IRR" ||
                kind is not ("rent" or "check" or "installment") || count > 120 || kind == "check" && count != 1 ||
                fields.Get("missing") is not ("skip" or "last") ||
                fields.Get("calendar") is not (null or "gregorian" or "persian") ||
                !DateOnly.TryParseExact(fields.Get("first"), "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var first) || first.Year is < 1900 or > 2200) return Invalid;

            // Validate every date before tracking rows. Rejected commands still persist their receipt.
            List<DueSlot> rows = [];
            for (int offset = 0; rows.Count < count; offset++)
            {
                var (day, exact) = DueMonths.At(first, offset, fields.Get("calendar") == "persian");
                if (day.Year > 2200) return Invalid;
                if (!exact && fields.Get("missing") == "skip") continue;
                rows.Add(new(scope.WorkspaceId, offset == 0 ? cmd.EntityId : Guid.CreateVersion7(),
                    cmd.EntityId, kind, title, amount, day, rows.Count + 1, (int)count));
            }
            db.Dues.AddRange(rows);
            return new(rows.Select(Project).ToArray(), EntityVersion: "1");
        }

        if (existing == null) return Invalid;
        string Version() => existing.Version.ToString(CultureInfo.InvariantCulture);
        Effect Changed() => new([], "due.changed", new("due_slot", existing.Id, Version()));
        if (existing.Cancelled || existing.PaymentId.HasValue || cmd.BaseVersion != Version()) return Changed();

        if (cmd.Type == "DeferDue")
        {
            fields.Only("dueDay");
            if (!DateOnly.TryParseExact(fields.Get("dueDay"), "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var day) || day <= existing.DueDay || day.Year > 2200) return Invalid;
            existing.OriginalDay ??= existing.DueDay;
            existing.DueDay = day;
            existing.Version++;
            return new([Project(existing)], EntityVersion: Version());
        }
        if (cmd.Type is "CancelDue" or "CancelFutureDues")
        {
            DueSlot[] targets = [existing];
            if (cmd.Type == "CancelFutureDues")
            {
                fields.Only("scope", "reviewed");
                if (fields.Get("scope") != "future") return Invalid;
                var reviewedSet = fields.Text("reviewed", 2880);
                // The workspace head is locked. Compare the entire reviewed suffix before mutating any row.
                targets = await db.Dues.Where(x => x.WorkspaceId == scope.WorkspaceId && x.PlanId == existing.PlanId
                    && x.Number >= existing.Number && !x.Cancelled && x.PaymentId == null)
                    .OrderBy(x => x.Number).ToArrayAsync(ct);
                var actual = string.Join(",", targets.Select(x => FormattableString.Invariant($"{x.Number}:{x.Version}")));
                if (reviewedSet != actual) return Changed();
            }
            else fields.Only();

            foreach (var target in targets)
            {
                target.Cancelled = true;
                target.Version++;
            }
            return new(targets.Select(Project).ToArray(), EntityVersion: Version());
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
        existing.Version++;
        return new([Project(existing), .. posted.Changes], EntityVersion: Version());
    }
}
