namespace Hamrah.Contracts;

public sealed record MoneyChoices(Guid[] Accounts, Dictionary<Guid, Guid> Categories);
public sealed record ApprovedItem(Guid ItemId, long Version, Command Action);
public sealed record Selection(ApprovedItem[] Items, Effect? Failure = null, Guid? Previous = null);
public interface IAssistant
{
    static IReadOnlyList<string> Supported { get; } = Array.AsReadOnly(new[]
        { "CaptureText", "ReviseDraftItem", "DismissDraftItem", "ConfirmDraftItems", "PreviewAssistantChanges", "ConfirmAssistantChanges" });
    Command[]? ResolveChanges(Command command);
    void DiscardStagedChanges();
    Task<bool> HasCaptures(Guid workspace, CancellationToken ct);
    Task<Change[]> Snapshot(Guid workspace, CancellationToken ct);
    Task<Effect> Edit(Guid workspace, string channel, Command command, MoneyChoices choices, CancellationToken ct);
    Task<Selection> Select(Guid workspace, Command command, MoneyChoices choices, Target? calendar, CancellationToken ct);
    Task<Change[]> Consume(Guid workspace, ApprovedItem[] items, CancellationToken ct);
    Task<Change[]> EraseTaskSource(Guid workspace, Guid task, CancellationToken ct);
}
