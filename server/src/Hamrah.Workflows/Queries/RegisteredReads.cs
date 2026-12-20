using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed record RegisteredQuery(string OperationName, JsonElement Variables);

/// <summary>Fixed execution plans for docs/22-operations.graphql. No client query text is executed.</summary>
public sealed partial class RegisteredReads(ICommandTransaction transaction, IAccounts accounts, IStream stream,
    IPlanning planning, IFinance finance, IAssistant assistant, TimeProvider clock)
{
    private static readonly CultureInfo Culture = CultureInfo.InvariantCulture;
    private const int PageSize = 20;
    private sealed record Cursor(Guid Workspace, Guid Member, Guid Device, Guid Epoch, long Revision,
        string Filter, Guid LastId);

    private sealed record Paging(Guid? After, Func<Guid, string> Encode)
    {
        public object Page<T>(IEnumerable<T> ordered, Func<T, Guid> key)
        {
            if (After is { } last) ordered = ordered.SkipWhile(x => key(x) != last).Skip(1);
            var batch = ordered.Take(PageSize + 1).ToArray();
            var hasNextPage = batch.Length > PageSize;
            var endCursor = hasNextPage ? Encode(key(batch[PageSize - 1])) : null;
            return new { nodes = batch.Take(PageSize).ToArray(), pageInfo = new { hasNextPage, endCursor } };
        }
    }

    private static Paging PageFor(Scope scope, string filter, JsonElement vars,
        Func<string, string> encode, Func<string, string> decode)
    {
        var cursor = new Cursor(scope.WorkspaceId, scope.MemberId, scope.DeviceId, scope.Epoch, scope.Revision,
            filter, Guid.Empty);
        Guid? last = null;
        if (vars.TryGetProperty("after", out var after) && after.ValueKind != JsonValueKind.Null)
        {
            var raw = Text(vars, "after", 2048);
            var previous = JsonSerializer.Deserialize<Cursor>(decode(raw)) ?? throw ApiFault.Invalid;
            if (previous.Workspace != scope.WorkspaceId || previous.Member != scope.MemberId ||
                previous.Device != scope.DeviceId || previous.Filter != filter) throw ApiFault.Invalid;
            if (previous.Epoch != scope.Epoch || previous.Revision != scope.Revision)
                throw new ApiFault(409, "read.stale_cursor");
            last = previous.LastId;
        }
        return new(last, id => encode(JsonSerializer.Serialize(cursor with { LastId = id })));
    }

    private static string Text(JsonElement vars, string key, int limit) =>
        vars.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String &&
        value.GetString() is { Length: > 0 } text && text.Length <= limit && !text.Contains('\0')
            ? text : throw ApiFault.Invalid;

    private static Guid Id(JsonElement vars, string key) =>
        Guid.TryParseExact(Text(vars, key, 36), "D", out var id) && id.Version is 4 or 7 ? id : throw ApiFault.Invalid;

    private static DateOnly Date(JsonElement vars, string key) =>
        DateOnly.TryParseExact(Text(vars, key, 10), "yyyy-MM-dd", Culture, DateTimeStyles.None, out var date) &&
        date.Year is > 1 and < 9999 ? date : throw ApiFault.Invalid;

    private static void Only(JsonElement vars, params string[] names)
    {
        if (vars.ValueKind != JsonValueKind.Object || vars.EnumerateObject().Any(v => !names.Contains(v.Name)))
            throw ApiFault.Invalid;
    }

    private static IEnumerable<Change> OpenDues(Change[] rows, string date) =>
        rows.Where(x => x.Kind == "due_slot" && Field(Value(x), "dueDay") == date &&
            Field(Value(x), "state") == "open").OrderBy(x => x.Id);

    public async Task<object> Execute(Credential credential, RegisteredQuery request, Func<string, string> encode,
        Func<string, string> decode, CancellationToken ct)
    {
        var vars = request.Variables;
        switch (request.OperationName)
        {
            case "Today": Only(vars, "ws", "day", "zone", "money", "after"); break;
            case "ReviewMoney": Only(vars, "ws", "from", "until", "after"); break;
            case "ReviewSchedule" or "ReviewDraft": Only(vars, "ws", "id"); break;
            default: throw ApiFault.Invalid;
        }
        var workspace = Id(vars, "ws");
        object result = null!;
        await transaction.Execute(async token =>
        {
            var (actor, member) = await accounts.Authorize(credential, workspace, token);
            var scope = await stream.Open(workspace, member, actor.DeviceId, token);
            var snapshot = new { workspaceId = workspace, scope.Epoch,
                revision = scope.Revision.ToString(Culture), asOf = clock.GetUtcNow() };
            switch (request.OperationName)
            {
                case "Today":
                    var day = Date(vars, "day");
                    var zone = Text(vars, "zone", 80);
                    if (!TimeZoneInfo.TryFindSystemTimeZoneById(zone, out var tz) || !tz.HasIanaId ||
                        !vars.TryGetProperty("money", out var money) ||
                        money.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw ApiFault.Invalid;
                    var showMoney = money.GetBoolean();
                    var tasksPage = PageFor(scope, $"Today/{day.DayNumber}/{showMoney}/{zone}", vars, encode, decode);
                    var tasks = Tasks(await planning.Snapshot(workspace, token), day, tasksPage);
                    if (!showMoney) result = new { today = new { snapshot, tasks } };
                    else
                    {
                        var moneyRows = await finance.Snapshot(workspace, token);
                        var ledger = new Ledger(moneyRows, day, day.AddDays(1));
                        var duePayments = OpenDues(moneyRows, day.ToString("yyyy-MM-dd", Culture))
                            .Select(x => new { installmentId = x.Id, x.Version, dueOn = day,
                                outstanding = Field(Value(x), "amount") }).ToArray();
                        result = new { today = new { snapshot, tasks, expenses = ledger.NetExpense, duePayments } };
                    }
                    break;
                case "ReviewMoney":
                    var from = Date(vars, "from");
                    var until = Date(vars, "until");
                    if (until.DayNumber - from.DayNumber is < 1 or > 366) throw ApiFault.Invalid;
                    var entriesPage = PageFor(scope, $"ReviewMoney/{from.DayNumber}/{until.DayNumber}", vars, encode, decode);
                    var report = new Ledger(await finance.Snapshot(workspace, token), from, until);
                    result = new { finances = report.View(snapshot, entriesPage) };
                    break;
                case "ReviewDraft":
                    result = new { draft = await Draft(workspace, Id(vars, "id"), snapshot, token) };
                    break;
                case "ReviewSchedule":
                    var id = Id(vars, "id");
                    result = new { scheduleProposal = Schedule(await planning.Snapshot(workspace, token), id, snapshot) };
                    break;
            }
        }, ct);
        return result;
    }
}
