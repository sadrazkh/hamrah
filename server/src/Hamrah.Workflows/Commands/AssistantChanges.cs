using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    private async Task<Outcome> AssistantChanges(Scope scope, string channel, Command command, bool reviewed,
        CancellationToken ct)
    {
        Outcome Reject(Effect failure)
        {
            assistant.DiscardStagedChanges();
            planning.DiscardStagedChanges();
            return stream.Append(scope, command, failure);
        }

        var actions = assistant.ResolveChanges(command);
        if (actions == null) return Reject(new([], "draft.invalid"));
        var preview = command.Type == "PreviewAssistantChanges";
        if (!preview)
        {
            var proposal = new Command(command.EntityId, command.EntityId, "PreviewAssistantChanges", null,
                command.Payload.GetProperty("proposal"));
            var prior = await stream.Lookup(scope, proposal.OperationId, proposal, ct);
            if (prior?.Status != "preview" || prior.Epoch != scope.Epoch)
                return Reject(new([], "draft.review_changed"));
        }

        var workspace = scope.WorkspaceId;
        var changes = new List<Change>();
        // Finance posts immediately through its owner. Run it last, once, and never during preview.
        foreach (var action in actions.OrderBy(a => a.Type is "CorrectEntry" or "CancelEntry"))
        {
            Effect result;
            if (action.Type == "TrashTask")
                result = await planning.Apply(workspace, action, ct);
            else if (action.Type is "DismissDraftItem" or "ReviseDraftItem")
                result = await assistant.Edit(workspace, channel, action, await finance.Choices(workspace, ct), ct);
            else
            {
                var entries = (await finance.Snapshot(workspace, ct)).Where(c => c.Kind == "entry").ToArray();
                var id = action.Payload.GetProperty("effectiveEntryId").GetGuid();
                var value = entries.SingleOrDefault(e => e.Id == id)?.Value;
                if (value == null || value.Value.GetProperty("kind").GetString() != "expense" ||
                    value.Value.GetProperty("rootEntryId").GetGuid() != action.EntityId ||
                    value.Value.GetProperty("chainVersion").GetString() != action.BaseVersion ||
                    entries.Any(e => e.Value!.Value.TryGetProperty("reversesId", out var r) && r.GetGuid() == id))
                    return Reject(new([], "draft.target_changed"));
                if (preview) continue;
                result = await finance.Apply(scope, action, reviewed, ct);
            }
            if (result.Error != null || result.Warning != null) return Reject(result);
            changes.AddRange(result.Changes);
        }
        if (preview)
        {
            assistant.DiscardStagedChanges();
            planning.DiscardStagedChanges();
            return stream.Append(scope, command, new([]));
        }
        if (actions.SingleOrDefault(a => a.Type == "TrashTask") is { } trash)
        {
            changes.AddRange(await assistant.EraseTaskSource(workspace, trash.EntityId, ct));
            await stream.Redact(scope, [.. changes], ct);
        }
        return stream.Append(scope, command, new([.. changes], EntityVersion: "1"));
    }
}
