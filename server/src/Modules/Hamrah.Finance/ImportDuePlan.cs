using System.Globalization;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    // Guest-only entry point. This links immutable expenses already present in the transaction.
    private async Task<Effect> ImportDuePlan(Guid workspace, Command cmd, Fields fields, CancellationToken ct)
    {
        fields.Only("kind", "title", "amount", "currency", "slots", "calendar");
        var kind = fields.Text("kind");
        var amount = fields.Amount();
        var title = fields.Text("title", 100);
        var slots = fields.Text("slots", 12000).Split(',');
        // Gregorian stays implicit, so each plan has one wire form and released digests do not change.
        if (fields.Get("calendar") is not (null or "persian")) return Invalid;
        var persian = fields.Get("calendar") != null;
        if (kind is not ("rent" or "check" or "installment") || fields.Get("currency") != "IRR" ||
            slots.Length is < 1 or > 120 || kind == "check" && slots.Length != 1) return Invalid;

        static Guid Id(string s) => Guid.TryParseExact(s, "D", out var id) && id.Version is 4 or 7 &&
            id.ToString() == s ? id : throw new InvalidInput();
        var ids = new HashSet<Guid> { cmd.EntityId };
        var payments = new HashSet<Guid>();
        var rows = new List<DueSlot>();
        foreach (var encoded in slots)
        {
            var tokens = encoded.Split(':');
            if (tokens.Length is < 3 or > 4 || tokens[2] is not ("open" or "paid" or "cancelled") ||
                (tokens[2] == "paid") != (tokens.Length == 4) ||
                !DateOnly.TryParseExact(tokens[1], "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var day) || day.Year is < 1900 or > 2200) return Invalid;
            var id = Id(tokens[0]);
            if (!ids.Add(id)) return Invalid;
            var row = new DueSlot(workspace, id, cmd.EntityId, kind, title, amount, day, rows.Count + 1, slots.Length)
            {
                Version = tokens[2] == "open" ? 1 : 2,
                Cancelled = tokens[2] == "cancelled",
                PaymentId = tokens.Length == 4 ? Id(tokens[3]) : null
            };
            if (row.PaymentId is Guid payment && !payments.Add(payment)) return Invalid;
            rows.Add(row);
        }
        var anchor = rows[0].DueDay;
        bool Matches(bool skip)
        {
            var offset = 0;
            foreach (var row in rows)
            {
                var next = DueMonths.At(anchor, offset++, persian);
                while (skip && !next.Exact) next = DueMonths.At(anchor, offset++, persian);
                if (next.Day != row.DueDay) return false;
            }
            return true;
        }
        if (!Matches(false) && !Matches(true)) return Invalid;
        if (await db.Dues.AnyAsync(x => x.WorkspaceId == workspace && (ids.Contains(x.Id) ||
                ids.Contains(x.PlanId) || x.PaymentId != null && payments.Contains(x.PaymentId.Value)), ct)) return Invalid;
        if (payments.Count > 0)
        {
            var count = await db.Entries.CountAsync(x => x.WorkspaceId == workspace && payments.Contains(x.Id)
                && x.Kind == "expense" && x.Sealed && x.ReplacesId == null &&
                !db.Entries.Any(e => e.WorkspaceId == workspace && e.ReversesId == x.Id) &&
                db.Postings.Any(p => p.WorkspaceId == workspace && p.EntryId == x.Id &&
                    p.Side == "credit" && p.AmountIrr == amount), ct);
            if (count != payments.Count) return Invalid;
        }
        db.Dues.AddRange(rows);
        await db.SaveChangesAsync(ct);
        return new(rows.Select(Project).ToArray(), EntityVersion: "1");
    }
}
