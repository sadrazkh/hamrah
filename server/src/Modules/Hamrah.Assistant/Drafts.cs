using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Assistant;

internal sealed partial class Drafts(AssistantDb db, TimeProvider clock) : IAssistant
{
    private static Change Project(Conversation c) => Wire.Upsert("conversation", c.Id, 1,
        new { c.Channel, c.Locale, state = "open" });
    private static Change Project(Capture c) => Wire.Upsert("capture", c.Id, 1,
        new { c.ConversationId, c.ClientRef, kind = "text", c.CapturedAt, c.TimeZone });
    private static Change Project(Item i) => Wire.Upsert("draft_item", i.Id, i.Version, new
        { i.CaptureId, i.Position, i.Intent, i.State, i.Missing, payload = JsonSerializer.Deserialize<JsonElement>(i.Payload) });
    private static Change Project(Consumption c) => Wire.Upsert("draft_use", c.Id, 1, new
        { c.ItemId, approvedVersion = c.ApprovedVersion.ToString(), c.OperationId, c.ResultKind, c.ResultId });

    public Task<bool> HasCaptures(Guid workspace, CancellationToken ct) =>
        db.Set<Capture>().AnyAsync(c => c.WorkspaceId == workspace, ct);

    public async Task<Change[]> Snapshot(Guid workspace, CancellationToken ct)
    {
        var conversations = await db.Set<Conversation>().AsNoTracking().Where(c => c.WorkspaceId == workspace)
            .OrderBy(c => c.Id).ToArrayAsync(ct);
        var captures = await db.Set<Capture>().AsNoTracking().Where(c => c.WorkspaceId == workspace)
            .OrderBy(c => c.Id).ToArrayAsync(ct);
        var items = await db.Set<Item>().AsNoTracking().Where(i => i.WorkspaceId == workspace && i.State != "erased")
            .OrderBy(i => i.CaptureId).ThenBy(i => i.Position).ToArrayAsync(ct);
        var uses = await db.Set<Consumption>().AsNoTracking().Where(c => c.WorkspaceId == workspace)
            .OrderBy(c => c.Id).ToArrayAsync(ct);
        return [.. conversations.Select(Project), .. captures.Select(Project), .. items.Select(Project),
            .. uses.Select(Project)];
    }

    private sealed class UnknownField : Exception;
    private static void Only(JsonElement p, params string[] keys)
    {
        if (p.ValueKind != JsonValueKind.Object || p.EnumerateObject().Any(x => !keys.Contains(x.Name)))
            throw new UnknownField();
    }

    private static string Text(JsonElement p, string key, int limit = 100)
    {
        if (!p.TryGetProperty(key, out var v) || v.ValueKind != JsonValueKind.String ||
            v.GetString() is not { } text || string.IsNullOrWhiteSpace(text) || text.Contains('\0') || text.Length > limit)
            throw new UnknownField();
        return text;
    }

    private static Guid Id(JsonElement p, string key) =>
        Guid.TryParseExact(Text(p, key), "D", out var id) && id.Version is 4 or 7 ? id : throw new UnknownField();

    private static Effect Invalid => new([], "draft.invalid");

    public async Task<Effect> Edit(Guid workspace, string channel, Command cmd, MoneyChoices choices, CancellationToken ct)
    {
        if (cmd.EntityId.Version is not (4 or 7) || cmd.Warnings != null) return Invalid;
        try
        {
            if (cmd.Type == "CaptureText") return await CaptureInput(workspace, channel, cmd, choices, ct);
            var item = await db.Set<Item>().FindAsync([workspace, cmd.EntityId], ct);
            if (item == null) return new([], "target.missing");
            if (item.State is not ("ready" or "incomplete") || cmd.BaseVersion != item.Version.ToString())
                return new([], "draft.changed", new("draft_item", item.Id, item.Version.ToString()));
            if (cmd.Type == "DismissDraftItem")
            {
                Only(cmd.Payload, "reason");
                if (cmd.Payload.TryGetProperty("reason", out _)) Text(cmd.Payload, "reason", 200);
                item.State = "dismissed";
            }
            else Revise(item, cmd.Payload, choices);
            item.Version++;
            return new([Project(item)]);
        }
        catch (UnknownField) { return Invalid; }
        catch (System.Text.RegularExpressions.RegexMatchTimeoutException) { return new([], "draft.rephrase"); }
    }

    // The ledger derives the business date from this instant. The text names a day without a time, and noon stays
    // on that day in every zone. Clients show the full date before confirmation.
    private static DateTimeOffset Noon(DateOnly day, string zone) =>
        new(TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(new TimeOnly(12, 0)), TimeZoneInfo.FindSystemTimeZoneById(zone)));

    public IncomeText? ReadIncome(string text, DateTimeOffset at, string zone, string locale) =>
        TextParser.ReadIncome(text, at, zone, locale) is { } found
            ? new(found.Title, found.Day is { } day ? Noon(day, zone) : at, found.Amount, found.Others) : null;

    public string? ReadAmount(string text) => TextParser.Amount(text);

    private async Task<Effect> CaptureInput(Guid workspace, string channel, Command cmd, MoneyChoices choices,
        CancellationToken ct)
    {
        var p = cmd.Payload;
        Only(p, "text", "timeZone", "capturedAt", "locale", "allowExternalProcessing");
        var locale = Text(p, "locale");
        var zone = Text(p, "timeZone", 80);
        var raw = Text(p, "capturedAt", 40);
        if (cmd.BaseVersion != null || !p.TryGetProperty("allowExternalProcessing", out var external)
            || external.ValueKind is not (JsonValueKind.True or JsonValueKind.False)
            || raw.Length < 20 || raw[10] != 'T' || !(raw.EndsWith('Z') || raw[^6] is '+' or '-')
            || !p.GetProperty("capturedAt").TryGetDateTimeOffset(out var stamp)) return Invalid;
        if (await db.Set<Capture>().FindAsync([workspace, cmd.EntityId], ct) != null)
            return new([], "capture.exists", new("capture", cmd.EntityId, "1"));
        stamp = stamp.ToUniversalTime().AddTicks(-(stamp.Ticks % 10));
        var parsed = TextParser.Parse(Text(p, "text", 4000), stamp, zone, locale);
        if (parsed.Count == 0) return new([], "draft.rephrase");

        var conversation = new Conversation(workspace, Guid.CreateVersion7(), channel, locale);
        var source = new Capture(workspace, cmd.EntityId, conversation.Id, cmd.OperationId, stamp, zone);
        db.Add(conversation);
        db.Add(source);
        var changes = new List<Change> { Project(conversation), Project(source) };
        var position = 0;
        foreach (var draft in parsed)
        {
            var fields = draft.Payload;
            var missing = draft.Missing.ToList();
            if (draft.Intent == "RecordExpense")
            {
                if (choices.Accounts.Length == 1) fields["accountId"] = choices.Accounts[0].ToString();
                else missing.Add("accountId");
                if (choices.Categories.Count == 1) fields["categoryId"] = choices.Categories.Keys.Single().ToString();
                else missing.Add("categoryId");
                fields["occurredAt"] = (draft.BusinessDay is { } day ? Noon(day, zone) : stamp)
                    .ToString("O", CultureInfo.InvariantCulture);
                fields["timeZone"] = zone;
            }
            var item = new Item(workspace, Guid.CreateVersion7(), source.Id, ++position, draft.Intent)
            {
                Payload = JsonSerializer.Serialize(fields), Missing = [.. missing],
                State = missing.Count == 0 ? "ready" : "incomplete"
            };
            db.Add(item);
            changes.Add(Project(item));
        }
        return new([.. changes]);
    }

    private static void Revise(Item item, JsonElement p, MoneyChoices choices)
    {
        Only(p, "field", "mode", "value");
        var field = Text(p, "field");
        var mode = Text(p, "mode");
        if (mode is not ("choice" or "freeText")) throw new UnknownField();
        var value = Text(p, "value", 1000);
        var data = JsonSerializer.Deserialize<Dictionary<string, string>>(item.Payload)!;
        if (item.Intent == "RecordExpense")
        {
            if (field == "amount")
            {
                if (mode == "freeText")
                {
                    value = TextParser.Amount(value) ?? throw new UnknownField();
                }
                if (!long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ||
                    n <= 0 || n.ToString(CultureInfo.InvariantCulture) != value) throw new UnknownField();
            }
            else
            {
                var id = Id(p, "value");
                if (field switch
                {
                    "accountId" => !choices.Accounts.Contains(id),
                    "categoryId" => !choices.Categories.ContainsKey(id),
                    _ => true
                }) throw new UnknownField();
                value = id.ToString();
            }
        }
        else if (!(field switch
        {
            "title" => value.Length <= 240,
            "dueDate" => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var date) && date.Year is >= 1900 and <= 2200,
            "dueTime" => TimeOnly.TryParseExact(value, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
            _ => false
        })) throw new UnknownField();
        data[field] = value;
        item.Payload = JsonSerializer.Serialize(data);
        item.Missing = item.Missing.Where(name => name != field).ToArray();
        item.State = item.Missing.Length == 0 ? "ready" : "incomplete";
    }
}
