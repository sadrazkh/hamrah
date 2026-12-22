using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

// The key is the Planning goal ID. Workflows resolves it inside the locked workspace.
internal sealed record SavingGoal(Guid WorkspaceId, Guid Id, Guid AccountId, long TargetIrr, DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
}

internal sealed record SavingAllocation(Guid WorkspaceId, Guid Id, Guid SavingId, Guid PostingId,
    long AmountIrr, DateTimeOffset CreatedAt);

internal sealed partial class Ledger
{
    private static Change SavingView(SavingGoal g, decimal total) => Wire.Upsert("saving_goal", g.Id, g.Version,
        new { goalId = g.Id, g.AccountId, target = g.TargetIrr.ToString(), progress = total.ToString(CultureInfo.InvariantCulture) });

    private static Change AllocationView(SavingAllocation a) => Wire.Upsert("saving_allocation", a.Id, 1,
        new { a.SavingId, a.PostingId, amount = a.AmountIrr.ToString(CultureInfo.InvariantCulture) });

    private async Task<Change[]> SavingImage(Guid workspace, CancellationToken ct)
    {
        var goals = await db.Set<SavingGoal>().AsNoTracking().Where(g => g.WorkspaceId == workspace)
            .OrderBy(g => g.Id).ToArrayAsync(ct);
        var lines = await db.Set<SavingAllocation>().AsNoTracking().Where(a => a.WorkspaceId == workspace)
            .OrderBy(a => a.Id).ToArrayAsync(ct);
        var totals = lines.GroupBy(a => a.SavingId).ToDictionary(group => group.Key, group => group.Sum(a => (decimal)a.AmountIrr));
        return [.. goals.Select(g => SavingView(g, totals.GetValueOrDefault(g.Id))), .. lines.Select(AllocationView)];
    }

    public async Task<Effect> Savings(Scope scope, Command cmd, GoalReference? goal, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        if (goal is not { Source: "finance", Unit: "IRR", Target: > 0, Archived: false } ||
            goal.Id != cmd.EntityId || cmd.Warnings != null || cmd.Payload.ValueKind != JsonValueKind.Object ||
            cmd.Payload.EnumerateObject().Any(p => p.Value.ValueKind != JsonValueKind.String) ||
            cmd.Payload.EnumerateObject().Select(p => p.Name).Distinct().Count() != cmd.Payload.EnumerateObject().Count())
            return Invalid;
        var workspace = scope.WorkspaceId;
        var saving = await db.Set<SavingGoal>().FindAsync([workspace, goal.Id], ct);
        var fields = new Fields(cmd.Payload);
        try
        {
            if (cmd.Type == "BindSavingGoal")
            {
                fields.Only("accountId", "goalVersion");
                var accountId = fields.Id("accountId");
                if (saving != null || cmd.BaseVersion != null || fields.Get("goalVersion") != goal.Version.ToString() ||
                    (await db.Accounts.FindAsync([workspace, accountId], ct))?.Kind is not ("bank" or "cash"))
                    return Invalid;
                saving = new(workspace, goal.Id, accountId, goal.Target, clock.GetUtcNow());
                db.Add(saving);
                return new([SavingView(saving, 0)], EntityVersion: "1");
            }
            if (cmd.Type != "AllocateSaving" || saving == null || saving.TargetIrr != goal.Target) return Invalid;
            if (cmd.BaseVersion != saving.Version.ToString())
                return new([], "saving.changed", new("saving_goal", saving.Id, saving.Version.ToString()));
            fields.Only("postingId", "amount");
            var id = fields.Id("postingId");
            if (!long.TryParse(fields.Get("amount"), NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var amount)
                || amount is 0 or long.MinValue || amount.ToString(CultureInfo.InvariantCulture) != fields.Get("amount"))
                return Invalid;
            // The workspace sync head serializes allocations and reversals. The runtime
            // has SELECT only on postings and must never require UPDATE for a row lock.
            var line = await db.Postings.FindAsync([workspace, id], ct);
            if (line == null || line.AccountId != saving.AccountId || (line.Side == "debit") != (amount > 0) ||
                !await db.Entries.AnyAsync(e => e.WorkspaceId == workspace && e.Id == line.EntryId && e.Sealed &&
                    e.Kind != "reversal" && e.Kind != "opening", ct) ||
                await db.Entries.AnyAsync(e => e.WorkspaceId == workspace && e.ReversesId == line.EntryId, ct))
                return Invalid;
            var used = db.Set<SavingAllocation>().Where(a => a.WorkspaceId == workspace && a.PostingId == id);
            if (await used.AnyAsync(a => a.SavingId == saving.Id, ct) ||
                await used.SumAsync(a => Math.Abs((decimal)a.AmountIrr), ct) + Math.Abs(amount) > line.AmountIrr)
                return new([], "saving.capacity");
            var changes = new List<Change>();
            await Allocate(saving, id, amount, changes, ct);
            return new([.. changes], EntityVersion: saving.Version.ToString());
        }
        catch (InvalidInput) { return Invalid; }
    }

    private async Task Allocate(SavingGoal saving, Guid posting, long amount, List<Change> changes, CancellationToken ct)
    {
        var total = await db.Set<SavingAllocation>().Where(a => a.WorkspaceId == saving.WorkspaceId && a.SavingId == saving.Id)
            .SumAsync(a => (decimal)a.AmountIrr, ct);
        var row = new SavingAllocation(saving.WorkspaceId, Guid.CreateVersion7(), saving.Id, posting, amount, clock.GetUtcNow());
        db.Add(row);
        saving.Version++;
        changes.Add(SavingView(saving, total + amount));
        changes.Add(AllocationView(row));
    }

    private async Task ReverseSavings(Document reversal, Guid original, List<Change> changes, CancellationToken ct)
    {
        var workspace = reversal.Header.WorkspaceId;
        var rows = await (from a in db.Set<SavingAllocation>()
            join p in db.Postings on new { a.WorkspaceId, Id = a.PostingId } equals new { p.WorkspaceId, p.Id }
            where a.WorkspaceId == workspace && p.EntryId == original
            orderby a.SavingId
            select new { a.SavingId, a.AmountIrr, p.LineNo, p.AccountId }).ToArrayAsync(ct);
        foreach (var row in rows)
        {
            var opposite = reversal.Lines.Single(p => p.LineNo == row.LineNo && p.AccountId == row.AccountId);
            var saving = await db.Set<SavingGoal>().SingleAsync(g => g.WorkspaceId == workspace && g.Id == row.SavingId, ct);
            await Allocate(saving, opposite.Id, checked(-row.AmountIrr), changes, ct);
        }
    }
}
