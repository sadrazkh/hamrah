using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Assistant;

internal sealed partial class Drafts
{
    public void DiscardStagedChanges() => db.ChangeTracker.Clear();

    private static void Exact(JsonElement row, params string[] fields)
    {
        Only(row, fields);
        if (!row.EnumerateObject().Select(x => x.Name).Order().SequenceEqual(fields.Order()))
            throw new UnknownField();
    }

    // The local picker supplies a typed selection. Never parse record IDs from assistant text.
    public Command[]? ResolveChanges(Command command)
    {
        try
        {
            var proposal = command.Payload;
            HashSet<Guid>? selected = null;
            if (command.Type == "ConfirmAssistantChanges")
            {
                if (command.BaseVersion != "1") return null;
                Exact(proposal, "proposal", "selected");
                selected = [];
                foreach (var target in Rows(proposal, "selected", 1, 2))
                    if (target.ValueKind != JsonValueKind.String || !target.TryGetGuid(out var id) ||
                        !selected.Add(id)) return null;
                proposal = proposal.GetProperty("proposal");
            }
            else if (command.OperationId != command.EntityId || command.BaseVersion != null || command.Warnings != null)
                return null;

            Exact(proposal, "source", "items");
            if (Text(proposal, "source") != "user") return null;
            var ids = new HashSet<Guid>();
            var actions = new List<Command>();
            var money = false;
            var trash = false;
            foreach (var item in Rows(proposal, "items", 1, 2))
            {
                Exact(item, "type", "targetId", "version", "changes");
                var id = Id(item, "targetId");
                if (!ids.Add(id)) return null;
                var type = Text(item, "type");
                var version = Text(item, "version");
                var changes = item.GetProperty("changes");
                if (changes.ValueKind != JsonValueKind.Object ||
                    changes.EnumerateObject().Any(x => x.Value.ValueKind != JsonValueKind.String)) return null;
                switch (type)
                {
                    case "ReviseDraftItem":
                        Exact(changes, "field", "mode", "value");
                        break;
                    case "DismissDraftItem":
                        Exact(changes);
                        break;
                    case "TrashTask":
                        if (trash) return null;
                        trash = true;
                        Exact(changes, "calendarVersion");
                        break;
                    case "CorrectEntry":
                    case "CancelEntry":
                        if (money) return null;
                        money = true;
                        if (type == "CorrectEntry")
                        {
                            Exact(changes, "effectiveEntryId", "amount", "currency");
                            var amount = Text(changes, "amount");
                            if (Text(changes, "currency") != "IRR" ||
                                !long.TryParse(amount, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ||
                                n <= 0 || n.ToString(CultureInfo.InvariantCulture) != amount) return null;
                        }
                        else Exact(changes, "effectiveEntryId");
                        Id(changes, "effectiveEntryId");
                        break;
                    default: return null;
                }
                if (selected == null || selected.Remove(id))
                    actions.Add(new(command.OperationId, id, type, version, changes,
                        type is "CorrectEntry" or "CancelEntry" ? command.Warnings : null));
            }
            if (selected is { Count: > 0 } || command.Warnings != null && actions.All(a => a.Warnings == null))
                return null;
            return [.. actions];
        }
        catch (UnknownField) { return null; }
    }
}
