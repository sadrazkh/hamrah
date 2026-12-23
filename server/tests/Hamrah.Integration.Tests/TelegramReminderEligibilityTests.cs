using Xunit;
using static Hamrah.Workflows.TelegramReminderEligibility;

namespace Hamrah.Integration.Tests;

public sealed class TelegramReminderEligibilityTests
{
    private static readonly DateTimeOffset Start = new(2026, 3, 21, 9, 0, 0, TimeSpan.FromMinutes(210));
    private static readonly Occurrence Timed = new("occurrence-a", Start, Done: false);

    [Fact]
    public void ReplaysEightTehranObservationsWithoutChangingDeliveryHistory()
    {
        var delivered = new HashSet<string>();
        var at = Start.AddMinutes(-10);
        Assert.False(IsDue(at, Timed, false, false, delivered));
        Assert.False(IsDue(at, Timed, true, true, delivered));
        Assert.True(IsDue(at, Timed, true, false, delivered));
        Assert.Empty(delivered);
        delivered.Add(Timed.Id);
        Assert.False(IsDue(at, Timed, true, false, delivered));
        Assert.False(IsDue(at, new("done", Start, true), true, false, delivered));
        Assert.False(IsDue(at, new("untimed", null, false), true, false, delivered));
        var moved = new Occurrence("occurrence-b", Start.AddMinutes(150), false);
        Assert.False(IsDue(at.AddHours(1), moved, true, false, delivered));
        Assert.True(IsDue(at.AddMinutes(150), moved, true, false, delivered));
    }

    [Fact]
    public void UsesExactInstantsAndRequiresCurrentConsent()
    {
        var at = Start.AddMinutes(-10).ToUniversalTime();
        var empty = new HashSet<string>();
        Assert.True(IsDue(at, Timed, true, false, empty));
        Assert.False(IsDue(at.AddTicks(1), Timed, true, false, empty));
        Assert.False(IsDue(at.AddTicks(-1), Timed, true, false, empty));
        Assert.False(IsDue(at, Timed, false, false, empty));
        Assert.False(IsDue(at, Timed with { Id = " " }, true, false, empty));
    }
}
