using System.Text.Json;
using System.Text.Json.Serialization;

namespace Hamrah.Contracts;

public sealed record Push(int SchemaVersion, Guid WorkspaceId, Guid Epoch, Command[] Commands, int? WritingVersion = null);
public sealed record Command(Guid OperationId, Guid EntityId, string Type, string? BaseVersion, JsonElement Payload,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] BalanceWarning[]? Warnings = null);
public sealed record BalanceWarning(Guid AccountId, string PolicyVersion, string ObservedRevision, string Code);
public sealed record Ack(Guid WorkspaceId, Guid Epoch, string Cursor);
public sealed record Change(string Kind, Guid Id, string Version, string Action,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JsonElement? Value);
public sealed record Target(string Kind, Guid Id, string Version);
public sealed record SeriesReview(string ObservedRevision, Guid[] NewIds, string ChangeDigest)
{
    public static string Digest(Change[] changes) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            JsonSerializer.SerializeToUtf8Bytes(changes, Wire.Options)));
}
public sealed record Outcome(Guid OperationId, string Status, string? Code = null, Guid? EntityId = null,
    string? EntityVersion = null, Guid? Epoch = null, string? Revision = null, Guid[]? ResultIds = null,
    Target[]? Current = null, BalanceWarning? Warning = null, Guid? OriginalOperationId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SeriesReview? SeriesReview = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Change[]? PreviewChanges = null);
public sealed record Effect(Change[] Changes, string? Error = null, Target? Conflict = null,
    BalanceWarning? Warning = null, string? EntityVersion = null);
public sealed record Scope(Guid WorkspaceId, Guid MemberId, Guid DeviceId, Guid Epoch, long Revision, long Floor);

public static class Wire
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
    public static Change Upsert(string kind, Guid id, long version, object value) =>
        new(kind, id, version.ToString(), "upsert", JsonSerializer.SerializeToElement(value, Options));
}

public interface IFinance
{
    static IReadOnlyList<string> Supported { get; } = Array.AsReadOnly(new[]
    {
        "CreateAccount", "SetBalancePolicy", "RecordExpense", "RecordIncome", "Transfer",
        "BindSavingGoal", "AllocateSaving", "OpenObligation", "SettleObligation", "ReverseObligation",
        "RecordPrincipal", "CorrectEntry", "CancelEntry", "ScheduleDues", "CancelDue", "CancelFutureDues", "DeferDue", "SettleDue"
    });
    Task<Change[]> Snapshot(Guid workspace, CancellationToken ct);
    Task<bool> HasAccounts(Guid workspace, CancellationToken ct);
    Task<Effect> Import(Scope scope, Command command, bool category, CancellationToken ct);
    Task<Effect> Savings(Scope scope, Command command, GoalReference? goal, CancellationToken ct);
    // Cash and bank accounts with the expense or the income categories.
    Task<MoneyChoices> Choices(Guid workspace, CancellationToken ct, string category = "expense");
    Task<Effect> Apply(Scope scope, Command command, bool reviewed, CancellationToken ct);
}

public sealed record TrashItem(Guid TaskId, string Version, string Title, DateTimeOffset DeletedAt,
    DateTimeOffset ExpiresAt);
public sealed record TrashPage(TrashItem[] Items, Guid? NextAfter);
public interface ITrashRetention
{
    Task<int> Sweep(CancellationToken ct);
}

public sealed record WritingPage(WritingRecord[] Items, Guid? NextAfter);
public sealed record WritingRecord(Guid Id, string Version, string State, DateTimeOffset? DeletedAt,
    JsonElement[]? Heads, WritingItem[]? Items);
public sealed record WritingItem(Guid ItemId, string Version, string Text, bool Done);

public sealed record GoalReference(Guid Id, Guid? ProjectId, string Source, long Target, string Unit,
    long Version, bool Archived);

public interface IPlanning
{
    static IReadOnlyList<string> WritingCommands { get; } = Array.AsReadOnly(new[]
    {
        "writing.create", "writing.edit", "writing.resolve", "writing.check",
        "writing.trash", "writing.restore", "writing.purge"
    });
    Task<GoalReference?> FindGoal(Guid workspace, Guid id, CancellationToken ct);
    Task<WritingPage> Writing(Guid workspace, Guid? after, CancellationToken ct);
    Task<Guid[]> ExistingWriting(Guid workspace, Guid[] sources, CancellationToken ct);

    static IReadOnlyList<string> Supported { get; } = Array.AsReadOnly(new[]
    {
        "CreateTask", "CreateRecurringTask", "ExtendRecurrence", "PreviewFutureSeries", "ApplyFutureSeries", "SetOccurrenceState",
        "MoveOccurrence", "SetReminder", "CreateBlock", "SetBlockLock", "CancelBlock",
        "ProposeMoves", "ApplyProposal", "TrashTask", "RestoreTask", "PurgeTask",
        "CreateProject", "ArchiveProject", "SetTaskProject", "CreateGoal", "LogGoalProgress",
        "CreateHabit", "CheckInHabit", "StartFocus", "PauseFocus", "ResumeFocus", "StopFocus"
    });
    Task<Change[]> Snapshot(Guid workspace, CancellationToken ct);
    Task<Effect> Apply(Guid workspace, Command command, CancellationToken ct, SeriesReview? review = null);
    Task<Guid[]> Retired(Guid workspace, Guid[] sources, CancellationToken ct);
    Task<bool> HasPlans(Guid workspace, CancellationToken ct);
    void DiscardStagedChanges();
    Task<Target?> Calendar(Guid workspace, CancellationToken ct);
    Task<TrashPage> Trash(Guid workspace, Guid? after, CancellationToken ct);
}

public interface IStream
{
    Task<Scope> Open(Guid workspace, Guid member, Guid device, CancellationToken ct);
    Task<Outcome?> Lookup(Scope scope, Guid operation, Command? retry, CancellationToken ct);
    Task<bool> Reviewed(Scope scope, Command command, CancellationToken ct);
    Change[] Track(Guid workspace, ApprovedItem[] items);
    Outcome Duplicate(Scope scope, Command command, Outcome original);
    Task Redact(Scope scope, Change[] changes, CancellationToken ct);
    Outcome Append(Scope scope, Command command, Effect effect);
    Task<object> Snapshot(Scope scope, string? page, CancellationToken ct);
    Task<object> Changes(Scope scope, string cursor, int limit, CancellationToken ct);
    Task Acknowledge(Scope scope, string cursor, CancellationToken ct);
}
