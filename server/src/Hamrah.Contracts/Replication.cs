using System.Text.Json;
using System.Text.Json.Serialization;

namespace Hamrah.Contracts;

public sealed record Push(int SchemaVersion, Guid WorkspaceId, Guid Epoch, Command[] Commands);
public sealed record Command(Guid OperationId, Guid EntityId, string Type, string? BaseVersion, JsonElement Payload);
public sealed record Ack(Guid WorkspaceId, Guid Epoch, string Cursor);
public sealed record Change(string Kind, Guid Id, string Version, string Action, JsonElement Value);
public sealed record Target(string Kind, Guid Id, string Version);
public sealed record Outcome(Guid OperationId, string Status, string? Code = null, Guid? EntityId = null,
    string? EntityVersion = null, Guid? Epoch = null, string? Revision = null, Guid[]? ResultIds = null,
    Target[]? Current = null);
public sealed record Effect(Change[] Changes, string? Error = null, Target? Conflict = null);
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

public interface IPlanning
{
    Task<Change[]> Snapshot(Guid workspace, CancellationToken ct);
    Task<Effect> Apply(Guid workspace, Command command, CancellationToken ct);
}

public interface IStream
{
    Task<Scope> Open(Guid workspace, Guid member, Guid device, CancellationToken ct);
    Task<Outcome?> Lookup(Scope scope, Guid operation, Command? retry, CancellationToken ct);
    Outcome Append(Scope scope, Command command, Effect effect);
    Task<object> Snapshot(Scope scope, string? page, CancellationToken ct);
    Task<object> Changes(Scope scope, string cursor, int limit, CancellationToken ct);
    Task Acknowledge(Scope scope, string cursor, CancellationToken ct);
}
