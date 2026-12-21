using System.Text.Json;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task HabitsAndFocusUseStableSlotsAndVersionedTransitions()
    {
        using var sample = JsonDocument.Parse(await File.ReadAllTextAsync(
            Path.Combine(AppContext.BaseDirectory, "habit-focus.json")));
        var fixture = sample.RootElement.GetProperty("habit");
        var plan = await Plan();
        var habit = Make("CreateHabit", fixture.EnumerateObject().Where(p => p.Name != "checks")
            .ToDictionary(p => p.Name, p => p.Value));
        Assert.Equal("accepted", (await plan.Push(habit)).Status);
        foreach (var row in fixture.GetProperty("checks").EnumerateArray())
        {
            var check = Make("CheckInHabit", new { habitId = habit.EntityId,
                localDate = row.GetProperty("date").GetString(), occurredAt = row.GetProperty("at").GetString() });
            var result = await plan.Push(check);
            Assert.Equal(row.GetProperty("result").GetString(), result.Code ?? result.Status);
            if (result.Status == "accepted") Assert.Equal(result.Revision, (await plan.Push(check)).Revision);
        }
        var log = Assert.Single(Kind(await plan.Records(), "habit_log"));
        Assert.Equal("2027-03-31", log.GetProperty("value").GetProperty("localDate").GetString());

        var focusSample = sample.RootElement.GetProperty("focus");
        string? Value(string key) => focusSample.GetProperty(key).GetString();
        var start = Make("StartFocus", new { at = Value("start") });
        Assert.Equal("accepted", (await plan.Push(start)).Status);
        Assert.Equal("focus.overlap", (await plan.Push(Make("StartFocus", new { at = "2027-01-01T10:01:00Z" }))).Code);
        Assert.Equal("focus.transition_invalid", (await plan.Push(Make("PauseFocus",
            new { at = "2027-01-01T09:59:00Z" }, start.EntityId, "1"))).Code);
        var pause = Make("PauseFocus", new { at = Value("pause") }, start.EntityId, "1");
        var paused = await plan.Push(pause);
        Assert.Equal("accepted", paused.Status);
        Assert.Equal(paused.Revision, (await plan.Push(pause)).Revision);
        Assert.Equal("version.changed", (await plan.Push(Make("StopFocus",
            new { at = "2027-01-01T10:05:00Z" }, start.EntityId, "1"))).Code);
        var resume = Make("ResumeFocus", new { at = Value("resume") }, start.EntityId, "2");
        var resumed = await plan.Push(resume);
        Assert.Equal("accepted", resumed.Status);
        Assert.Equal(resumed.Revision, (await plan.Push(resume)).Revision);
        Assert.Equal("accepted", (await plan.Push(Make("StopFocus",
            new { at = Value("stop") }, start.EntityId, "3"))).Status);
        var focus = Assert.Single(Kind(await plan.Records(), "focus_session")).GetProperty("value");
        Assert.Equal(Value("pausedMilliseconds"), focus.GetProperty("pausedMilliseconds").GetString());
        Assert.Equal(Value("activeMilliseconds"), focus.GetProperty("activeMilliseconds").GetString());
        Assert.Equal("stopped", focus.GetProperty("state").GetString());
    }
}
