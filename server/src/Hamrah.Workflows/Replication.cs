using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed class Replication(ICommandTransaction transaction, IAccounts accounts, IStream stream, IPlanning planning,
    IFinance finance)
{
    private async Task<T> Execute<T>(Credential credential, Guid workspace, Func<Scope, Task<T>> action,
        CancellationToken ct)
    {
        if (workspace == default) throw ApiFault.Invalid;
        T result = default!;
        await transaction.Execute(async token =>
        {
            var (actor, member) = await accounts.Authorize(credential, workspace, token);
            var scope = await stream.Open(workspace, member, actor.DeviceId, token);
            result = await action(scope);
        }, ct);
        return result;
    }

    public Task<Outcome> Push(Credential credential, Guid workspace, Guid epoch, Command command, CancellationToken ct)
        => Execute(credential, workspace, async scope =>
        {
            if (epoch != scope.Epoch) throw new ApiFault(409, "sync.epoch_changed");
            if (await stream.Lookup(scope, command.OperationId, command, ct) is { } original) return original;
            var reviewed = command.Warnings is [BalanceWarning] && IFinance.Supported.Contains(command.Type)
                && await stream.Reviewed(scope, command, ct);
            var effect = IFinance.Supported.Contains(command.Type)
                ? await finance.Apply(scope, command, reviewed, ct)
                : command.Warnings != null ? new Effect([], "command.invalid")
                : await planning.Apply(workspace, command, ct);
            if (effect.Changes.Any(c => c.Action == "delete")) await stream.Redact(scope, effect.Changes, ct);
            return stream.Append(scope, command, effect);
        }, ct);

    public Task<TrashPage> Trash(Credential credential, Guid workspace, Guid? after, CancellationToken ct)
        => Execute(credential, workspace, _ => planning.Trash(workspace, after, ct), ct);

    public Task<Outcome> Receipt(Credential credential, Guid workspace, Guid operation, CancellationToken ct)
        => Execute(credential, workspace, async scope =>
            await stream.Lookup(scope, operation, null, ct) ?? throw new ApiFault(404, "receipt.missing"), ct);

    public Task<object> Snapshot(Credential credential, Guid workspace, string? page, CancellationToken ct)
        => Execute(credential, workspace, s => stream.Snapshot(s, page, ct), ct);

    public Task<object> Changes(Credential credential, Guid workspace, string cursor, int limit, CancellationToken ct)
        => Execute(credential, workspace, s => stream.Changes(s, cursor, limit, ct), ct);

    public Task Ack(Credential credential, Ack input, CancellationToken ct)
        => Execute(credential, input.WorkspaceId, async scope =>
        {
            if (input.Epoch != scope.Epoch) throw new ApiFault(409, "sync.epoch_changed");
            await stream.Acknowledge(scope, input.Cursor, ct);
            return true;
        }, ct);
}
