using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace Hamrah.Assistant;

internal sealed partial class Drafts
{
    private static JsonElement[] Rows(JsonElement p, string name, int min, int max)
    {
        if (!p.TryGetProperty(name, out var a) || a.ValueKind != JsonValueKind.Array ||
            a.GetArrayLength() < min || a.GetArrayLength() > max) throw new UnknownField();
        return a.EnumerateArray().ToArray();
    }

    public async Task<Selection> Select(Guid workspace, Command cmd, MoneyChoices choices, Target? calendar,
        CancellationToken ct)
    {
        try
        {
            Only(cmd.Payload, "items", "targets");
            if (cmd.BaseVersion != "1" || cmd.Warnings is { Length: not 1 } || cmd.Warnings is [null])
                throw new UnknownField();
            var items = Rows(cmd.Payload, "items", 1, 20);
            var targets = Rows(cmd.Payload, "targets", 0, 100);
            var ids = new HashSet<Guid>();
            var expected = new HashSet<Target>();
            var approved = new List<ApprovedItem>();
            var previous = new HashSet<Guid>();
            foreach (var requested in items)
            {
                Only(requested, "itemId", "version");
                var id = Id(requested, "itemId");
                if (!ids.Add(id)) throw new UnknownField();
                var item = await db.Set<Item>().FindAsync([workspace, id], ct);
                if (item == null || item.CaptureId != cmd.EntityId) return new([], new([], "target.missing"));
                var version = Text(requested, "version");
                if (item.State is "used" or "erased")
                {
                    var use = await db.Set<Consumption>().SingleAsync(u => u.WorkspaceId == workspace && u.ItemId == id, ct);
                    if (use.ApprovedVersion.ToString() != version) throw new UnknownField();
                    previous.Add(use.OperationId);
                    continue;
                }
                if (item.Version.ToString() != version || item.State != "ready")
                    return new([], new([], "draft.changed", new("draft_item", item.Id, item.Version.ToString())));
                var body = JsonSerializer.Deserialize<JsonElement>(item.Payload);
                if (item.Intent == "CreateTask")
                {
                    if (calendar != null) expected.Add(calendar);
                }
                else
                {
                    var account = Id(body, "accountId");
                    var category = Id(body, "categoryId");
                    if (!choices.Accounts.Contains(account) || !choices.Categories.TryGetValue(category, out var ledger))
                        return new([], new([], "draft.target_changed"));
                    expected.Add(new("ledger_account", account, "1"));
                    expected.Add(new("ledger_account", ledger, "1"));
                    expected.Add(new("category", category, "1"));
                }
                approved.Add(new(id, item.Version, new Command(cmd.OperationId, Guid.CreateVersion7(), item.Intent,
                    null, body, item.Intent == "RecordExpense" ? cmd.Warnings : null)));
            }
            if (previous.Count > 0)
                return approved.Count == 0 && previous.Count == 1
                    ? new([], Previous: previous.Single()) : new([], new([], "draft.partially_used"));
            if (approved.Select(a => a.Action.Type).Distinct().Count() != approved.Count ||
                (cmd.Warnings != null && !approved.Any(a => a.Action.Type == "RecordExpense"))) throw new UnknownField();
            foreach (var target in targets)
            {
                Only(target, "kind", "id", "version");
                if (!expected.Remove(new(Text(target, "kind"), Id(target, "id"), Text(target, "version"))))
                    return new([], new([], "draft.target_changed"));
            }
            if (expected.Count != 0) return new([], new([], "draft.target_changed"));
            return new([.. approved]);
        }
        catch (UnknownField) { return new([], Invalid); }
    }

    public async Task<Change[]> Consume(Guid workspace, ApprovedItem[] items, CancellationToken ct)
    {
        var changes = new List<Change>();
        foreach (var approved in items)
        {
            var item = await db.Set<Item>().FindAsync([workspace, approved.ItemId], ct);
            if (item is not { State: "ready" } || item.Version != approved.Version)
                throw new InvalidOperationException("Draft changed during confirmation.");
            var action = approved.Action;
            var use = new Consumption(workspace, Guid.CreateVersion7(), item.Id, item.Version, action.OperationId,
                action.Type == "CreateTask" ? "task" : "entry", action.EntityId, clock.GetUtcNow());
            item.State = "used";
            item.Version++;
            db.Add(use);
            changes.Add(Project(item));
            changes.Add(Project(use));
        }
        return [.. changes];
    }

    public async Task<Change[]> EraseTaskSource(Guid workspace, Guid task, CancellationToken ct)
    {
        var use = await db.Set<Consumption>().SingleOrDefaultAsync(u =>
            u.WorkspaceId == workspace && u.ResultKind == "task" && u.ResultId == task, ct);
        if (use == null) return [];
        var item = await db.Set<Item>().SingleAsync(i => i.WorkspaceId == workspace && i.Id == use.ItemId, ct);
        if (item.State == "erased") return [];
        item.Payload = "{}";
        item.State = "erased";
        item.Version++;
        return [new Change("draft_item", item.Id, item.Version.ToString(), "delete", null)];
    }
}
