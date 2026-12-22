using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger
{
    private async Task<Effect> Configure(Guid workspace, Command cmd, Fields fields, CancellationToken ct,
        Guid? categoryId = null)
    {
        var now = clock.GetUtcNow();
        var changes = new List<Change>();
        Policy policy;
        Account? created = null;
        if (cmd.Type == "CreateAccount")
        {
            fields.Only("name", "kind", "currency", "openingAmount", "openingDate", "unknownPolicy", "negativePolicy");
            if (fields.Get("currency") != "IRR") return Invalid;
            var kind = fields.Text("kind");
            var accountClass = kind switch
            {
                "expense" or "income" => kind,
                "cash" or "bank" or "receivable" => "asset",
                "payable" => "liability",
                _ => throw new InvalidInput()
            };
            if (await db.Accounts.FindAsync([workspace, cmd.EntityId], ct) != null)
                return new([], "account.exists", new("ledger_account", cmd.EntityId, "1"));
            created = new(workspace, cmd.EntityId, fields.Text("name"), accountClass,
                kind is "expense" or "income" ? "category" : kind, "IRR", now);
            changes.Add(Project(created));
            if (kind is not ("cash" or "bank"))
            {
                fields.Only("name", "kind", "currency");
                db.Add(created);
                if (created.Kind == "category")
                {
                    var category = new Category(workspace, categoryId ?? Guid.CreateVersion7(), created.Id, created.Name, now);
                    db.Add(category);
                    changes.Add(Project(category));
                }
                return new([.. changes]);
            }
            policy = new(workspace, Guid.CreateVersion7(), created.Id, now);
        }
        else
        {
            fields.Only("unknownPolicy", "negativePolicy", "openingAmount", "openingDate");
            var existing = await db.Policies.FindAsync([workspace, cmd.EntityId], ct);
            if (existing == null) return new([], "policy.missing");
            if (existing.Version.ToString() != cmd.BaseVersion)
                return new([], "policy.changed", new("balance_policy", existing.Id, existing.Version.ToString()));
            if (fields.Get("negativePolicy") == null || fields.Get("unknownPolicy") == null) return Invalid;
            policy = existing;
        }
        var unknown = fields.Get("unknownPolicy") ?? "warn";
        var negative = fields.Get("negativePolicy") ?? "warn";
        if (!Valid(unknown) || !Valid(negative)) return Invalid;
        static bool Valid(string mode) => mode is "allow" or "warn" or "block";
        long opening = 0;
        DateOnly? date = null;
        if (fields.Get("openingAmount") != null || fields.Get("openingDate") != null)
        {
            if (policy.OpeningState != "unknown") return new([], "opening.already_known");
            opening = fields.Amount("openingAmount", true);
            date = fields.Date();
        }
        Document? document = null;
        if (opening > 0)
        {
            var equity = await db.Accounts.SingleOrDefaultAsync(a => a.WorkspaceId == workspace && a.Kind == "opening", ct);
            if (equity == null)
            {
                equity = new(workspace, Guid.CreateVersion7(), "Opening equity", "equity", "opening", "IRR", now);
                db.Add(equity);
                changes.Add(Project(equity));
            }
            var id = Guid.CreateVersion7();
            const string zone = "Asia/Tehran";
            var instant = TimeZoneInfo.ConvertTimeToUtc(date!.Value.ToDateTime(new TimeOnly(12, 0)),
                TimeZoneInfo.FindSystemTimeZoneById(zone));
            document = Build(new(workspace, id, cmd.OperationId, 1, "opening", instant, zone,
                date.Value, null, null, null, id, 1, now, true),
                new(policy.AccountId, "debit", opening), new(equity.Id, "credit", opening));
        }

        if (created != null) db.Add(created);
        if (document != null)
        {
            // Publish account rows only within the still-open coordinator transaction.
            await db.SaveChangesAsync(ct);
            await Post(document, changes, ct);
        }
        if (created == null) policy.Version++;
        else db.Add(policy);
        policy.UnknownPolicy = unknown;
        policy.NegativePolicy = negative;
        if (date != null)
        {
            policy.OpeningState = opening == 0 ? "zero" : "posted";
            policy.OpeningDate = date;
            policy.OpeningEntryId = document?.Header.Id;
        }
        changes.Add(Project(policy));
        return new([.. changes], EntityVersion: created == null ? policy.Version.ToString() : "1");
    }

    private async Task<decimal> Balance(Guid workspace, Guid id, CancellationToken ct) =>
        await db.Postings.Where(p => p.WorkspaceId == workspace && p.AccountId == id)
            .SumAsync(p => p.Side == "debit" ? (decimal)p.AmountIrr : -(decimal)p.AmountIrr, ct);

    private async Task<Effect> Commit(Scope scope, Command cmd, bool reviewed, Document[] documents, long version,
        CancellationToken ct, Account? newPrincipal = null)
    {
        var workspace = scope.WorkspaceId;
        var acknowledged = cmd.Warnings?.Single();
        var matched = false;
        foreach (var group in documents.SelectMany(d => d.Lines).GroupBy(p => p.AccountId))
        {
            decimal delta = group.Sum(p => p.Side == "debit" ? (decimal)p.AmountIrr : -(decimal)p.AmountIrr);
            var account = newPrincipal?.Id == group.Key
                ? newPrincipal : await db.Accounts.FindAsync([workspace, group.Key], ct);
            if (account == null) return new([], "account.missing");
            if (account.Kind is "receivable" or "payable")
            {
                var total = await Balance(workspace, account.Id, ct) + delta;
                if (account.Kind == "payable" ? total > 0 : total < 0) return new([], "principal.exceeded");
            }
            if (delta >= 0 || account.Kind is not ("cash" or "bank")) continue;
            var policy = await db.Policies.SingleAsync(p => p.WorkspaceId == workspace && p.AccountId == account.Id, ct);
            var unknown = policy.OpeningState == "unknown";
            if (!unknown && await Balance(workspace, account.Id, ct) + delta >= 0) continue;
            var code = unknown ? "balance.unknown" : "balance.negative";
            var mode = unknown ? policy.UnknownPolicy : policy.NegativePolicy;
            if (mode == "block") return new([], code + ".blocked");
            if (mode == "allow") continue;
            var warning = new BalanceWarning(account.Id, policy.Version.ToString(), scope.Revision.ToString(), code);
            if (!reviewed || warning != acknowledged) return new([], Warning: warning);
            matched = true;
        }
        if (acknowledged != null && !matched) return new([], "warning.stale");
        var changes = new List<Change>();
        if (newPrincipal != null)
        {
            // Validate warnings first. The posting function needs this FK in the open transaction.
            db.Add(newPrincipal);
            await db.SaveChangesAsync(ct);
            changes.Add(Project(newPrincipal));
        }
        foreach (var document in documents) await Post(document, changes, ct);
        return new([.. changes], EntityVersion: version.ToString());
    }
}
