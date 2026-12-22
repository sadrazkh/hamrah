using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    private static Change Project(Obligation row) => Wire.Upsert("obligation", row.Id, row.Version, new
    {
        row.Title, row.Kind, row.PrincipalAccountId, amount = row.Amount.ToString(),
        outstanding = row.Outstanding.ToString(), currency = "IRR", row.State
    });

    private static Change Project(Allocation row) => Wire.Upsert("obligation_allocation", row.Id, 1, new
    {
        row.ObligationId, row.EntryId, row.AccountId, row.Action, row.Method, row.ReversesId,
        amount = row.Amount.ToString(), fee = row.Fee.ToString(), interest = row.Interest.ToString(),
        obligationVersion = row.Version.ToString()
    });

    private async Task<Change[]> ObligationImage(Guid workspace, CancellationToken ct)
    {
        var items = await db.Set<Obligation>().AsNoTracking().Where(o => o.WorkspaceId == workspace)
            .OrderBy(o => o.Id).ToArrayAsync(ct);
        var history = await db.Set<Allocation>().AsNoTracking().Where(a => a.WorkspaceId == workspace)
            .OrderBy(a => a.ObligationId).ThenBy(a => a.Version).ToArrayAsync(ct);
        return [.. items.Select(Project), .. history.Select(Project)];
    }

    private async Task<Effect> Obligations(Scope scope, Command cmd, Fields f, bool reviewed, CancellationToken ct)
    {
        var workspace = scope.WorkspaceId;
        var now = clock.GetUtcNow();
        var opening = cmd.Type == "OpenObligation";
        var row = await db.Set<Obligation>().FindAsync([workspace, cmd.EntityId], ct);
        if (opening)
        {
            f.Only("kind", "title", "amount", "currency", "accountId", "occurredAt", "timeZone");
            var kind = f.Text("kind");
            if (row != null || cmd.BaseVersion != null || kind is not ("receivable" or "borrowing")) return Invalid;
            row = new(workspace, cmd.EntityId, Guid.CreateVersion7(), kind, f.Text("title"), f.Amount());
        }
        else
        {
            if (row == null) return new([], "obligation.missing");
            if (cmd.BaseVersion != row.Version.ToString() || row.State == "cancelled")
                return new([], "obligation.changed", new("obligation", row.Id, row.Version.ToString()));
        }

        var version = checked(row.Version + 1);
        var claim = row.Kind == "receivable";
        var id = Guid.CreateVersion7();
        var history = db.Set<Allocation>();
        Account? principal = null;
        long outstanding;
        Document document;
        Allocation allocation;
        var cancelled = false;
        if (cmd.Type == "ReverseObligation")
        {
            f.Only("entryId");
            var entry = f.Id("entryId");
            var original = await history.SingleOrDefaultAsync(x => x.WorkspaceId == workspace &&
                x.ObligationId == row.Id && x.EntryId == entry && x.ReversesId == null, ct);
            if (original == null || await history.AnyAsync(x => x.WorkspaceId == workspace &&
                x.ReversesId == entry, ct)) return new([], "allocation.unavailable");
            cancelled = original.Action is "lend" or "borrow";
            if (cancelled && row.Outstanding != row.Amount) return new([], "obligation.has_settlements");
            outstanding = cancelled ? 0 : checked(row.Outstanding + original.Amount);
            var header = await db.Entries.SingleAsync(x => x.WorkspaceId == workspace && x.Id == entry, ct);
            var legs = await db.Postings.Where(x => x.WorkspaceId == workspace && x.EntryId == entry)
                .OrderBy(x => x.LineNo).ToArrayAsync(ct);
            document = Build(new(workspace, id, cmd.OperationId, 1, "reversal", header.OccurredAt, header.TimeZone,
                header.BusinessDate, null, entry, null, null, null, now, true),
                legs.Select(x => new Leg(x.AccountId, x.Side == "credit" ? "debit" : "credit", x.AmountIrr)).ToArray());
            allocation = original with { Id = Guid.CreateVersion7(), EntryId = id, Version = version,
                Action = "reversal", ReversesId = entry };
        }
        else
        {
            if (!opening) f.Only("accountId", "currency", "amount", "occurredAt", "timeZone", "method",
                "fee", "feeCategoryId", "interest", "interestCategoryId");
            var method = opening ? "cash" : f.Text("method");
            var wallet = await db.Accounts.FindAsync([workspace, f.Id("accountId")], ct);
            if (wallet?.Kind is not ("cash" or "bank") || method is not ("cash" or "clearedCheck") ||
                f.Get("currency") != "IRR") return Invalid;
            var (instant, zone, day) = f.When();
            var amount = f.Amount();
            if (!opening && amount > row.Outstanding) return new([], "principal.exceeded");
            outstanding = opening ? amount : row.Outstanding - amount;
            if (opening) principal = new(workspace, row.PrincipalAccountId, row.Title,
                claim ? "asset" : "liability", claim ? "receivable" : "payable", "IRR", now);
            var action = claim ? (opening ? "lend" : "collect") : (opening ? "borrow" : "repay");
            var outgoing = action is "lend" or "repay";
            var legs = new List<Leg>();
            if (outgoing) legs.Add(new(row.PrincipalAccountId, "debit", amount));
            async Task<long> Charge(string key)
            {
                var field = key + "CategoryId";
                if (f.Get(key) == null && f.Get(field) == null) return 0;
                if (action != "repay") throw new InvalidInput();
                var category = await db.Categories.FindAsync([workspace, f.Id(field)], ct);
                if (category == null || (await db.Accounts.FindAsync([workspace, category.AccountId], ct))?.Class != "expense"
                    || legs.Any(x => x.Account == category.AccountId)) throw new InvalidInput();
                var cost = f.Amount(key);
                legs.Add(new(category.AccountId, "debit", cost));
                return cost;
            }
            var fee = await Charge("fee");
            var interest = await Charge("interest");
            legs.Add(new(wallet.Id, outgoing ? "credit" : "debit", checked(amount + fee + interest)));
            if (!outgoing) legs.Add(new(row.PrincipalAccountId, "credit", amount));
            document = Build(new(workspace, id, cmd.OperationId, 1, action, instant, zone,
                day, null, null, null, id, 1, now, true), legs.ToArray());
            allocation = new(workspace, Guid.CreateVersion7(), row.Id, version, id, wallet.Id,
                action, method, amount, fee, interest, null);
        }

        var effect = await Commit(scope, cmd, reviewed, [document], version, ct, principal);
        if (effect.Error != null || effect.Warning != null) return effect;
        row.Version = version;
        row.Outstanding = outstanding;
        row.State = cancelled ? "cancelled" : outstanding == 0 ? "settled" : "open";
        if (opening) db.Add(row);
        db.Add(allocation);
        return effect with { Changes = [Project(row), .. effect.Changes, Project(allocation)] };
    }
}
