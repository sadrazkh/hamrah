using Hamrah.Contracts;
using System.Text.Json;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed class Planner(DatabaseTests tests, Credential key, Guid workspace, Guid epoch, string cursor)
    {
        public Guid Space => workspace;
        public Task<Outcome> Push(Command cmd) => tests.Stream(r => r.Push(key, workspace, epoch, cmd, default));
        public async Task<JsonElement[]> Records()
        {
            var image = await tests.Stream(r => r.Snapshot(key, workspace, null, default));
            return JsonSerializer.SerializeToElement(image, Wire.Options).GetProperty("records").EnumerateArray().ToArray();
        }
        public async Task<JsonElement> Changes() => JsonSerializer.SerializeToElement(
            await tests.Stream(r => r.Changes(key, workspace, cursor, 100, default)), Wire.Options);
    }

    private async Task<Planner> Plan()
    {
        var (key, space, epoch, cursor) = await StartStream();
        return new(this, key, space, epoch, cursor);
    }

    private static JsonElement[] Kind(JsonElement[] rows, string kind) =>
        rows.Where(x => x.GetProperty("kind").GetString() == kind).ToArray();

    [Theory]
    [InlineData("persian", "2024-09-21", "2025-04-20", "clamp", "2024-10-21", 8)]
    [InlineData("persian", "2024-09-21", "2025-04-20", "skip", "2025-04-20", 2)]
    [InlineData("gregorian", "2024-01-31", "2024-03-31", "clamp", "2024-02-29", 3)]
    [InlineData("gregorian", "2024-01-31", "2024-03-31", "skip", "2024-03-31", 2)]
    public async Task PlanningAnchorsResumeAfterShortMonths(string calendar, string dueDate, string endsOn,
        string monthPolicy, string nextDate, int count)
    {
        var plan = await Plan();
        var cmd = Make("CreateRecurringTask", new { title = "ماهانه", dueDate, endsOn, calendar,
            frequency = "monthly", monthPolicy });
        var results = await Task.WhenAll(plan.Push(cmd), plan.Push(cmd));
        Assert.All(results, x => Assert.Equal("1", x.Revision));
        var records = await plan.Records();
        Assert.Empty(Kind(records, "reminder"));
        var rule = Assert.Single(Kind(records, "recurrence")).GetProperty("value");
        Assert.Equal(31, rule.GetProperty("anchorDay").GetInt32());
        var slots = Kind(records, "occurrence").Select(x => x.GetProperty("value")).ToArray();
        Assert.All(slots, x => Assert.False(x.TryGetProperty("plannedTime", out _)));
        var dates = slots.Select(x => x.GetProperty("plannedDate").GetString()).Order().ToArray();
        Assert.Equal(count, dates.Length);
        Assert.Equal(dueDate, dates[0]);
        Assert.Equal(nextDate, dates[1]);
        Assert.Equal(endsOn, dates[^1]);
    }

    [Fact]
    public async Task PlanningMoveKeepsSlotAndSiblingsAndReschedulesOnlyOneReminder()
    {
        var plan = await Plan();
        var cmd = Make("CreateRecurringTask", new { title = "Call", dueDate = "2026-12-17", dueTime = "09:00",
            timeZone = Zone, frequency = "weekly", endsOn = "2026-12-24" });
        var result = await plan.Push(cmd);
        var ids = result.ResultIds!;
        var slot = ids[2];
        var first = await plan.Records();
        Assert.Equal(2, Kind(first, "reminder").Length);
        JsonElement Reminder(JsonElement[] data) => Kind(data, "reminder").Single(x =>
            x.GetProperty("value").GetProperty("occurrenceId").GetGuid() == slot);
        Assert.Equal(DateTimeOffset.Parse("2026-12-17T05:20Z"), Reminder(first).GetProperty("value")
            .GetProperty("triggerAt").GetDateTimeOffset());
        var move = Make("MoveOccurrence", new { plannedDate = "2026-12-18", plannedTime = "10:00", timeZone = Zone },
            slot, "1");
        Assert.Equal("accepted", (await plan.Push(move)).Status);
        Assert.Equal("conflict", (await plan.Push(move with { OperationId = Guid.NewGuid() })).Status);
        var after = await plan.Records();
        var moved = Kind(after, "occurrence").Single(x => x.GetProperty("id").GetGuid() == slot).GetProperty("value");
        Assert.Equal("2026-12-17", moved.GetProperty("slotKey").GetString());
        Assert.Equal("2026-12-18", moved.GetProperty("plannedDate").GetString());
        Assert.Equal("2", Reminder(after).GetProperty("version").GetString());
        Assert.Equal(DateTimeOffset.Parse("2026-12-18T06:20Z"), Reminder(after).GetProperty("value")
            .GetProperty("triggerAt").GetDateTimeOffset());
        var done = Make("SetOccurrenceState", new { state = "done", changedAt = When }, slot, "2");
        Assert.Equal("accepted", (await plan.Push(done)).Status);
        var final = await plan.Records();
        Assert.Equal("open", Kind(final, "task").Single().GetProperty("value").GetProperty("state").GetString());
        Assert.Equal("cancelled", Reminder(final).GetProperty("value").GetProperty("state").GetString());
        Assert.Equal("occurrence.completed", (await plan.Push(move with { OperationId = Guid.NewGuid(), BaseVersion = "3" })).Code);
        var extend = Make("ExtendRecurrence", new { endsOn = "2026-12-31" }, ids[1], "1");
        Assert.Equal("accepted", (await plan.Push(extend)).Status);
        Assert.Equal("conflict", (await plan.Push(extend with { OperationId = Guid.NewGuid() })).Status);
        Assert.Equal(3, Kind(await plan.Records(), "occurrence").Length);
    }

    [Fact]
    public async Task PlanningRejectsGapsAmbiguityAndOversizedSeriesWithoutPartialWrites()
    {
        var plan = await Plan();
        foreach (var date in new[] { "2026-03-08", "2026-11-01" })
        {
            var bad = Make("CreateTask", new { title = "Invalid", dueDate = date, timeZone = "America/New_York",
                dueTime = date.Contains("03-08") ? "02:30" : "01:30" });
            Assert.Equal("rejected", (await plan.Push(bad)).Status);
        }
        var huge = Make("CreateRecurringTask", new { title = "Too long", frequency = "daily",
            dueDate = "2025-01-01", endsOn = "2026-01-02" });
        Assert.Equal("series.range_too_large", (await plan.Push(huge)).Code);
        Assert.Empty(await plan.Records());
        var task = Make("CreateTask", new { title = "Call", dueDate = "2026-12-17", dueTime = "09:00",
            timeZone = Zone, reminderMinutes = -1 });
        var created = await plan.Push(task);
        Assert.Empty(Kind(await plan.Records(), "reminder"));
        var slot = created.ResultIds![1];
        Assert.Equal("accepted", (await plan.Push(Make("SetReminder", new { reminderMinutes = 0 }, slot, "1"))).Status);
        Assert.Single(Kind(await plan.Records(), "reminder"));
    }
}
