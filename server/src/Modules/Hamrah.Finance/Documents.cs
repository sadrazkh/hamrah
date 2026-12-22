using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    private async Task<Effect> Record(Scope scope, Command cmd, Fields fields, bool reviewed, CancellationToken ct)
    {
        if (fields.Get("currency") != "IRR") return Invalid;
        var workspace = scope.WorkspaceId;
        var (instant, zone, day) = fields.When();
        var amount = fields.Amount();
        if (await db.Entries.FindAsync([workspace, cmd.EntityId], ct) != null)
            return new([], "entry.exists", new("entry", cmd.EntityId, "1"));

        async Task<Guid> Cash(string field)
        {
            var account = await db.Accounts.FindAsync([workspace, fields.Id(field)], ct);
            if (account?.Kind is not ("cash" or "bank")) throw new InvalidInput();
            return account.Id;
        }
        async Task<Guid> CategoryAccount(string field, string type)
        {
            var category = await db.Categories.FindAsync([workspace, fields.Id(field)], ct);
            if (category == null || (await db.Accounts.FindAsync([workspace, category.AccountId], ct))?.Class != type)
                throw new InvalidInput();
            return category.AccountId;
        }

        string kind;
        string? description = null;
        Leg[] lines;
        if (cmd.Type == "Transfer")
        {
            fields.Only("fromAccountId", "toAccountId", "currency", "amount", "occurredAt", "timeZone",
                "fee", "feeCategoryId");
            var from = await Cash("fromAccountId");
            var to = await Cash("toAccountId");
            if (from == to || (fields.Get("fee") == null) != (fields.Get("feeCategoryId") == null)) return Invalid;
            kind = "transfer";
            if (fields.Get("fee") == null) lines = [new(to, "debit", amount), new(from, "credit", amount)];
            else
            {
                var fee = fields.Amount("fee");
                lines = [new(to, "debit", amount), new(from, "credit", checked(amount + fee)),
                    new(await CategoryAccount("feeCategoryId", "expense"), "debit", fee)];
            }
        }
        else if (cmd.Type == "RecordPrincipal")
        {
            fields.Only("accountId", "principalAccountId", "action", "amount", "currency", "occurredAt", "timeZone");
            kind = fields.Text("action");
            if (kind is not ("lend" or "collect" or "borrow" or "repay")) return Invalid;
            var cash = await Cash("accountId");
            var principal = await db.Accounts.FindAsync([workspace, fields.Id("principalAccountId")], ct);
            if (principal == null || principal.Kind != (kind is "lend" or "collect" ? "receivable" : "payable"))
                return Invalid;
            if (await db.Set<Obligation>().AnyAsync(o => o.WorkspaceId == workspace &&
                o.PrincipalAccountId == principal.Id, ct)) return new([], "obligation.required");
            lines = kind is "lend" or "repay"
                ? [new(principal.Id, "debit", amount), new(cash, "credit", amount)]
                : [new(cash, "debit", amount), new(principal.Id, "credit", amount)];
        }
        else
        {
            fields.Only("accountId", "categoryId", "amount", "currency", "occurredAt", "timeZone", "description");
            kind = cmd.Type == "RecordExpense" ? "expense" : "income";
            var cash = await Cash("accountId");
            var category = await CategoryAccount("categoryId", kind);
            if (fields.Get("description") != null) description = fields.Text("description", 500);
            lines = kind == "expense" ? [new(category, "debit", amount), new(cash, "credit", amount)]
                : [new(cash, "debit", amount), new(category, "credit", amount)];
        }

        var document = Build(new(workspace, cmd.EntityId, cmd.OperationId, 1, kind, instant, zone,
            day, description, null, null, cmd.EntityId, 1, clock.GetUtcNow(), true), lines);
        return await Commit(scope, cmd, reviewed, [document], 1, ct);
    }

    private async Task<Effect> Correct(Scope scope, Command cmd, Fields fields, bool reviewed, CancellationToken ct)
    {
        var cancel = cmd.Type == "CancelEntry";
        if (cancel) fields.Only("effectiveEntryId", "reason");
        else
        {
            fields.Only("effectiveEntryId", "amount", "currency", "reason");
            if (fields.Get("currency") != "IRR") return Invalid;
        }
        var workspace = scope.WorkspaceId;
        var latest = await db.Entries.Where(e => e.WorkspaceId == workspace && e.RootEntryId == cmd.EntityId)
            .OrderByDescending(e => e.ChainVersion).FirstOrDefaultAsync(ct);
        if (latest == null || latest.Kind == "opening") return new([], "entry.unavailable");
        if (await db.Set<Allocation>().AnyAsync(a => a.WorkspaceId == workspace &&
            a.EntryId == latest.Id, ct)) return new([], "obligation.required");
        var version = latest.ChainVersion!.Value;
        if (await db.Entries.AnyAsync(e => e.WorkspaceId == workspace && e.ReversesId == latest.Id, ct))
            return new([], "entry.cancelled");
        if (latest.Id != fields.Id("effectiveEntryId") || version.ToString() != cmd.BaseVersion)
            return new([], "entry.changed", new("entry", latest.Id, version.ToString()));
        var lines = await db.Postings.Where(p => p.WorkspaceId == workspace && p.EntryId == latest.Id)
            .OrderBy(p => p.LineNo).ToArrayAsync(ct);
        var now = clock.GetUtcNow();
        var reason = fields.Get("reason") == null ? null : fields.Text("reason", 400);
        var reversal = Build(new(workspace, Guid.CreateVersion7(), cmd.OperationId, 1, "reversal",
            latest.OccurredAt, latest.TimeZone, latest.BusinessDate, reason, latest.Id, null, null, null, now, true),
            lines.Select(p => new Leg(p.AccountId, p.Side == "credit" ? "debit" : "credit", p.AmountIrr)).ToArray());
        if (cancel) return await Commit(scope, cmd, reviewed, [reversal], checked(version + 1), ct);
        var amount = fields.Amount();
        if (amount == lines[0].AmountIrr) return new([], "entry.unchanged");
        var fee = lines.Length == 3 ? lines[2].AmountIrr : 0L;
        var replacement = Build(latest with { Id = Guid.CreateVersion7(), OperationId = cmd.OperationId,
                Ordinal = 2, ReplacesId = latest.Id, ChainVersion = checked(version + 1), CreatedAt = now },
            lines.Select(p => new Leg(p.AccountId, p.Side, p.LineNo switch
                { 1 => amount, 2 => checked(amount + fee), _ => p.AmountIrr })).ToArray());
        return await Commit(scope, cmd, reviewed, [reversal, replacement], version + 1, ct);
    }
}
