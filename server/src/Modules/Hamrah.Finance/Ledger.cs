using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed partial class Ledger(FinanceDb db, TimeProvider clock) : IFinance
{
    private static readonly JsonSerializerOptions DatabaseJson = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
    private sealed record Document(Entry Header, Posting[] Lines);
    private sealed record Leg(Guid Account, string Side, long Amount);
    private sealed class InvalidInput : Exception;

    private static Effect Invalid => new([], "command.invalid");

    private sealed class Fields(JsonElement payload)
    {
        private readonly Dictionary<string, string> values = payload.EnumerateObject()
            .ToDictionary(p => p.Name, p => p.Value.GetString()!);

        public void Only(params string[] names)
        {
            if (values.Keys.Except(names).Any() || values.Values.Any(x => x.Contains('\0'))) throw new InvalidInput();
        }

        public string? Get(string name) => values.GetValueOrDefault(name);

        public string Text(string name, int max = 120) =>
            Get(name) is { } s && !string.IsNullOrWhiteSpace(s) && s.Length <= max ? s : throw new InvalidInput();

        public Guid Id(string name) =>
            Guid.TryParseExact(Get(name), "D", out var id) && id.Version is 4 or 7 ? id : throw new InvalidInput();

        public long Amount(string name = "amount", bool zero = false)
        {
            var raw = Get(name);
            if (!long.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var value)
                || value.ToString(CultureInfo.InvariantCulture) != raw || (!zero && value == 0)) throw new InvalidInput();
            return value;
        }

        public DateOnly Date() => DateOnly.TryParseExact(Get("openingDate"), "yyyy-MM-dd",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) && date.Year is > 1 and < 9999
            ? date : throw new InvalidInput();

        public (DateTimeOffset Instant, string Zone, DateOnly Day) When()
        {
            var zone = Text("timeZone", 80);
            var raw = Text("occurredAt", 40);
            if (raw.Length < 20 || raw[10] != 'T' || !(raw.EndsWith('Z') || raw[^6] is '+' or '-') ||
                !DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.None, out var time)
                || time.Year is 1 or 9999 || !TimeZoneInfo.TryFindSystemTimeZoneById(zone, out var tz)
                || !tz.HasIanaId) throw new InvalidInput();
            var utc = time.ToUniversalTime();
            utc = utc.AddTicks(-(utc.Ticks % 10));
            return (utc, zone, DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(utc, tz).DateTime));
        }
    }

    public Task<bool> HasAccounts(Guid workspace, CancellationToken ct) =>
        db.Accounts.AnyAsync(a => a.WorkspaceId == workspace, ct);

    public async Task<Effect> Import(Scope scope, Command command, bool category, CancellationToken ct)
    {
        if (command.Type == "ImportDuePlan")
        {
            if (command.Payload.EnumerateObject().Any(p => p.Value.ValueKind != JsonValueKind.String)) return Invalid;
            try { return await ImportDuePlan(scope.WorkspaceId, command, new Fields(command.Payload), ct); }
            catch (InvalidInput) { return Invalid; }
        }
        // A category owns a separate, server-allocated backing account. Preserve the reviewed category ID.
        var effect = category
            ? await Execute(scope, command with { EntityId = Guid.CreateVersion7() }, false, ct, command.EntityId)
            : await Apply(scope, command, false, ct);
        if (command.Type == "CreateAccount" && effect.Error == null && effect.Warning == null)
            await db.SaveChangesAsync(ct);
        return effect;
    }

    public Task<Effect> Apply(Scope scope, Command command, bool reviewed, CancellationToken ct) =>
        Execute(scope, command, reviewed, ct, null);

    private async Task<Effect> Execute(Scope scope, Command command, bool reviewed, CancellationToken ct,
        Guid? categoryId)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        if (command.EntityId.Version is not (4 or 7) || command.Payload.ValueKind != JsonValueKind.Object
            || command.Payload.EnumerateObject().Any(p => p.Value.ValueKind != JsonValueKind.String)
            || command.Warnings is { Length: 0 or > 1 } || command.Warnings?.Any(w => w == null) == true)
            return Invalid;
        try
        {
            var fields = new Fields(command.Payload);
            if (command.Type is "OpenObligation" or "SettleObligation" or "ReverseObligation")
                return await Obligations(scope, command, fields, reviewed, ct);
            var update = command.Type is "SetBalancePolicy" or "CorrectEntry" or "CancelEntry" or "SettleDue" or "CancelDue" or "CancelFutureDues" or "DeferDue";
            if (update != (command.BaseVersion != null)) return Invalid;
            if (command.Type is "ScheduleDues" or "SettleDue" or "CancelDue" or "CancelFutureDues" or "DeferDue")
                return await Dues(scope, command, fields, reviewed, ct);
            if (command.Type is "SetBalancePolicy" or "CreateAccount")
                return command.Warnings != null ? Invalid : await Configure(scope.WorkspaceId, command, fields, ct, categoryId);
            if (command.Type is "CorrectEntry" or "CancelEntry")
                return await Correct(scope, command, fields, reviewed, ct);
            return await Record(scope, command, fields, reviewed, ct);
        }
        catch (InvalidInput) { return Invalid; }
        catch (OverflowException) { return new([], "amount.overflow"); }
    }

    private static Document Build(Entry header, params Leg[] legs) => new(header,
        legs.Select((leg, index) => new Posting(header.WorkspaceId, Guid.CreateVersion7(), header.Id, leg.Account,
            index + 1, leg.Side, leg.Amount, header.CreatedAt)).ToArray());

    private async Task Post(Document document, List<Change> changes, CancellationToken ct)
    {
        var header = JsonSerializer.Serialize(document.Header, DatabaseJson);
        var lines = JsonSerializer.Serialize(document.Lines, DatabaseJson);
        await db.Database.ExecuteSqlAsync($"SELECT finance.post_document({header}::jsonb,{lines}::jsonb)", ct);
        changes.Add(Project(document.Header));
        changes.AddRange(document.Lines.Select(Project));
        if (document.Header.ReversesId is Guid original)
            await ReverseSavings(document, original, changes, ct);
    }

    private static Change Project(Entry e) => Wire.Upsert("entry", e.Id, 1, new
    {
        e.OperationId, e.Ordinal, e.Kind, e.OccurredAt, e.TimeZone, e.BusinessDate, e.Description,
        e.ReversesId, e.ReplacesId, e.RootEntryId, chainVersion = e.ChainVersion?.ToString()
    });
    private static Change Project(Posting p) => Wire.Upsert("posting", p.Id, 1, new
        { p.EntryId, p.AccountId, p.LineNo, p.Side, amount = p.AmountIrr.ToString() });
    private static Change Project(Account a) => Wire.Upsert("ledger_account", a.Id, 1,
        new { a.Name, accountClass = a.Class, a.Kind, a.Currency });
    private static Change Project(Category c) => Wire.Upsert("category", c.Id, 1, new { c.AccountId, c.Title });
    private static Change Project(Policy p) => Wire.Upsert("balance_policy", p.Id, p.Version, new
        { p.AccountId, p.OpeningState, p.OpeningDate, p.OpeningEntryId, p.UnknownPolicy, p.NegativePolicy });

    public async Task<MoneyChoices> Choices(Guid workspace, CancellationToken ct, string category = "expense")
    {
        var accounts = await db.Accounts.Where(a => a.WorkspaceId == workspace && (a.Kind == "bank" || a.Kind == "cash"))
            .Select(a => a.Id).ToArrayAsync(ct);
        var categories = await (from c in db.Categories
            join a in db.Accounts on new { c.WorkspaceId, Id = c.AccountId } equals new { a.WorkspaceId, a.Id }
            where c.WorkspaceId == workspace && a.Class == category
            select new { c.Id, c.AccountId }).ToDictionaryAsync(c => c.Id, c => c.AccountId, ct);
        return new(accounts, categories);
    }

    public async Task<Change[]> Snapshot(Guid workspace, CancellationToken ct)
    {
        var accounts = await db.Accounts.AsNoTracking().Where(a => a.WorkspaceId == workspace).OrderBy(a => a.Id).ToListAsync(ct);
        var categories = await db.Categories.AsNoTracking().Where(c => c.WorkspaceId == workspace).OrderBy(c => c.Id).ToListAsync(ct);
        var policies = await db.Policies.AsNoTracking().Where(p => p.WorkspaceId == workspace).OrderBy(p => p.Id).ToListAsync(ct);
        var entries = await db.Entries.AsNoTracking().Where(e => e.WorkspaceId == workspace && e.Sealed)
            .OrderBy(e => e.CreatedAt).ThenBy(e => e.Id).ToListAsync(ct);
        var lines = await db.Postings.AsNoTracking().Where(p => p.WorkspaceId == workspace)
            .OrderBy(p => p.EntryId).ThenBy(p => p.LineNo).ToListAsync(ct);
        var dues = await db.Dues.AsNoTracking().Where(d => d.WorkspaceId == workspace)
            .OrderBy(d => d.DueDay).ThenBy(d => d.Id).ToListAsync(ct);
        return [.. await ObligationImage(workspace, ct), .. dues.Select(Project), .. accounts.Select(Project), .. categories.Select(Project), .. policies.Select(Project),
            .. entries.Select(Project), .. lines.Select(Project), .. await SavingImage(workspace, ct)];
    }
}
