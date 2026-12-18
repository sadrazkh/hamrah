namespace Hamrah.Contracts;

public sealed record NewWorkspace(Guid Id, Guid OwnerId, string Name, string Locale, DateTimeOffset CreatedAt);
public sealed record WorkspaceResult(Guid WorkspaceId, Guid Epoch);

public interface IAccessCommands
{
    Task AddPersonalSpace(NewWorkspace space, CancellationToken ct);
    Task RevokeDevice(Guid userId, Guid deviceId, CancellationToken ct);
}

public interface ISyncCommands
{
    void Start(NewWorkspace space, Guid epoch);
}

public interface ICommandTransaction
{
    Task Execute(Func<CancellationToken, Task> action, CancellationToken ct);
}

public interface IDatabaseStatus
{
    Task<bool> IsReady(CancellationToken ct);
}
