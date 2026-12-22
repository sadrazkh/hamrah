using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication(ICommandTransaction transaction, IAccounts accounts, IStream stream, IPlanning planning,
    IFinance finance, IAssistant assistant)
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
            var reviewed = command.Warnings is [BalanceWarning] &&
                (IFinance.Supported.Contains(command.Type) || command.Type is "ConfirmDraftItems" or "ConfirmAssistantChanges")
                && await stream.Reviewed(scope, command, ct);
            if (IAssistant.Supported.Contains(command.Type) && command.Type is "PreviewAssistantChanges" or "ConfirmAssistantChanges")
                return await AssistantChanges(scope, credential.Channel, command, reviewed, ct);
            if (IAssistant.Supported.Contains(command.Type))
                return await Draft(scope, credential.Channel, command, reviewed, ct);
            SeriesReview? review = null;
            if (command.Type == "ApplyFutureSeries" && command.Warnings == null)
            {
                if (!command.Payload.TryGetProperty("previewId", out var value) ||
                    value.ValueKind != System.Text.Json.JsonValueKind.String || !value.TryGetGuid(out var previewId))
                    return stream.Append(scope, command, new([], "command.invalid"));
                var preview = command with { OperationId = previewId, Type = "PreviewFutureSeries" };
                var receipt = await stream.Lookup(scope, previewId, preview, ct);
                review = receipt?.SeriesReview;
                if (review == null || receipt!.Epoch != scope.Epoch || review.ObservedRevision != scope.Revision.ToString())
                    return stream.Append(scope, command, new([], "series.review_changed"));
            }
            var effect = command.Type is "BindSavingGoal" or "AllocateSaving"
                ? await finance.Savings(scope, command, await planning.FindGoal(workspace, command.EntityId, ct), ct)
                : IFinance.Supported.Contains(command.Type)
                ? await finance.Apply(scope, command, reviewed, ct)
                : command.Warnings != null ? new Effect([], "command.invalid")
                : await planning.Apply(workspace, command, ct, review);
            if (command.Type != "PreviewFutureSeries" && effect.Changes.Any(c => c.Action == "delete"))
            {
                if (effect.Changes.Any(c => c.Action == "delete" && c.Kind == "task"))
                {
                    var erased = await assistant.EraseTaskSource(workspace, command.EntityId, ct);
                    effect = effect with { Changes = [.. effect.Changes, .. erased] };
                }
                await stream.Redact(scope, effect.Changes, ct);
            }
            return stream.Append(scope, command, effect);
        }, ct);

    private async Task<Outcome> Draft(Scope scope, string channel, Command cmd, bool reviewed, CancellationToken ct)
    {
        var workspace = scope.WorkspaceId;
        var choices = await finance.Choices(workspace, ct);
        if (cmd.Type != "ConfirmDraftItems")
            return stream.Append(scope, cmd, await assistant.Edit(workspace, channel, cmd, choices, ct));
        var selection = await assistant.Select(workspace, cmd, choices, await planning.Calendar(workspace, ct), ct);
        if (selection.Failure != null) return stream.Append(scope, cmd, selection.Failure);
        if (selection.Previous is Guid previous)
        {
            var receipt = await stream.Lookup(scope, previous, cmd with { OperationId = previous }, ct);
            if (receipt == null || receipt.Status != "accepted" || receipt.Epoch != scope.Epoch)
                return stream.Append(scope, cmd, new([], "draft.reconcile"));
            return stream.Duplicate(scope, cmd, receipt);
        }

        // Stage planning first. No participant flushes planning until Finance accepts the entire selection.
        var changes = new List<Change>();
        foreach (var item in selection.Items.OrderBy(i => i.Action.Type == "RecordExpense"))
        {
            var effect = item.Action.Type == "CreateTask"
                ? await planning.Apply(workspace, item.Action, ct)
                : await finance.Apply(scope, item.Action, reviewed, ct);
            if (effect.Warning != null || effect.Error != null)
            {
                planning.DiscardStagedChanges();
                return stream.Append(scope, cmd, effect);
            }
            changes.AddRange(effect.Changes);
        }
        changes.AddRange(await assistant.Consume(workspace, selection.Items, ct));
        changes.AddRange(stream.Track(workspace, selection.Items));
        return stream.Append(scope, cmd, new([.. changes], EntityVersion: "1"));
    }

    public Task<object> Writing(Credential credential, Guid workspace, Guid epoch, Guid? after,
        long? revision, CancellationToken ct) => Execute<object>(credential, workspace, async scope =>
    {
        if (scope.Epoch != epoch) throw new ApiFault(409, "sync.epoch_changed");
        if (revision.HasValue && revision != scope.Revision) throw new ApiFault(409, "sync.snapshot_required");
        var page = await planning.Writing(workspace, after, ct);
        return new { epoch, revision = scope.Revision.ToString(System.Globalization.CultureInfo.InvariantCulture),
            page.Items, page.NextAfter };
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
