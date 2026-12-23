namespace Hamrah.Workflows;

/// <summary>Evaluate the exact default trigger for a current, authorized occurrence.</summary>
public static class TelegramReminderEligibility
{
    public sealed record Occurrence(string Id, DateTimeOffset? Start, bool Done);

    public static bool IsDue(DateTimeOffset now, Occurrence current, bool consent, bool muted,
        IReadOnlySet<string> delivered) =>
        consent && !muted && !current.Done && !string.IsNullOrWhiteSpace(current.Id)
        && current.Start is DateTimeOffset start && start - now == TimeSpan.FromMinutes(10)
        && !delivered.Contains(current.Id);
}
