namespace Hamrah.Contracts;

public sealed record MoneyChoices(Guid[] Accounts, Dictionary<Guid, Guid> Categories);
// The first income of a message. Amount is null if it is missing or unclear. Rest holds the parts it does not cover.
public sealed record IncomeText(string Title, DateTimeOffset OccurredAt, string? Amount, string[] Rest);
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
    IncomeText? ReadIncome(string text, DateTimeOffset at, string zone, string locale);
    // Whole rials of an amount with an explicit unit, or null.
    string? ReadAmount(string text);
    Task<Selection> Select(Guid workspace, Command command, MoneyChoices choices, Target? calendar, CancellationToken ct);
    Task<Change[]> Consume(Guid workspace, ApprovedItem[] items, CancellationToken ct);
    Task<Change[]> EraseTaskSource(Guid workspace, Guid task, CancellationToken ct);
}
