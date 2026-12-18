using Hamrah.Contracts;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static Command Appointment(int hour, Guid? slot = null) => Make("CreateBlock", new
    {
        title = "Focus", startAt = $"2026-12-17T{hour:00}:00:00+03:30",
        endAt = $"2026-12-17T{hour + 1:00}:00:00+03:30", timeZone = Zone, occurrenceId = slot,
        occurrenceVersion = slot == null ? null : "1"
    });
    private static object Move(Guid blockId, int hour) => new
    {
        blockId, version = "1", startAt = $"2026-12-17T{hour:00}:00:00+03:30",
        endAt = $"2026-12-17T{hour + 1:00}:00:00+03:30"
    };
    private static Command Approve(Guid proposal, string calendarVersion, params Guid[] blocks) =>
        Make("ApplyProposal", new { calendarVersion, targets = blocks.Select(id => new Target("block", id, "1")) },
            proposal, "1");

    [Fact]
    public async Task CalendarSwapRequiresExactApprovalAndReplaysOnce()
    {
        var plan = await Plan();
        var a = Appointment(8);
        var b = Appointment(9);
        await plan.Push(a);
        await plan.Push(b);
        Assert.Equal("block.overlap", (await plan.Push(Appointment(8))).Code);
        var bad = Make("ProposeMoves", new { calendarVersion = "2", moves = new[] { Move(a.EntityId, 9) } });
        Assert.Equal("block.overlap", (await plan.Push(bad)).Code);
        var preview = Make("ProposeMoves", new { calendarVersion = "2",
            moves = new[] { Move(a.EntityId, 9), Move(b.EntityId, 8) } });
        Assert.Equal("accepted", (await plan.Push(preview)).Status);
        Assert.Equal("proposal.targets_changed", (await plan.Push(Approve(preview.EntityId, "2", a.EntityId))).Code);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM planning.calendar_block WHERE workspace_id=$1 AND version>1", plan.Space));
        var apply = Approve(preview.EntityId, "2", a.EntityId, b.EntityId);
        var results = await Task.WhenAll(plan.Push(apply), plan.Push(apply));
        Assert.All(results, x => Assert.Equal("4", x.Revision));
        var rows = await plan.Records();
        var blocks = Kind(rows, "block");
        Assert.All(blocks, x => Assert.Equal("2", x.GetProperty("version").GetString()));
        Assert.Equal(DateTimeOffset.Parse("2026-12-17T09:00:00+03:30"), blocks.Single(x =>
            x.GetProperty("id").GetGuid() == a.EntityId).GetProperty("value").GetProperty("startAt").GetDateTimeOffset());
        Assert.Equal("3", Assert.Single(Kind(rows, "calendar_state")).GetProperty("version").GetString());
    }

    [Fact]
    public async Task CalendarLocksAndDeadlinesInvalidateProposals()
    {
        var plan = await Plan();
        var task = await plan.Push(Make("CreateTask", new { title = "Call", dueDate = "2026-12-17",
            dueTime = "10:00", timeZone = Zone }));
        var slot = task.ResultIds![1];
        var block = Appointment(8, slot);
        Assert.Equal("accepted", (await plan.Push(block)).Status);
        Assert.Equal("block.ineligible", (await plan.Push(Appointment(11, slot))).Code);
        var earlier = Make("MoveOccurrence", new { plannedDate = "2026-12-16", plannedTime = "10:00", timeZone = Zone },
            slot, "1");
        Assert.Equal("block.deadline", (await plan.Push(earlier)).Code);
        Assert.Equal("1", Assert.Single(Kind(await plan.Records(), "occurrence")).GetProperty("version").GetString());
        var preview = Make("ProposeMoves", new { calendarVersion = "2", moves = new[] { Move(block.EntityId, 7) } });
        Assert.Equal("accepted", (await plan.Push(preview)).Status);
        await plan.Push(Make("SetBlockLock", new { locked = true }, block.EntityId, "1"));
        foreach (var version in new[] { "2", "3" })
            Assert.Equal("calendar.changed", (await plan.Push(Approve(preview.EntityId, version, block.EntityId))).Code);
        Assert.Equal("block.locked", (await plan.Push(Make("CancelBlock", new { }, block.EntityId, "2"))).Code);
        Assert.Equal(1L, await Sql("""
            SELECT count(*) FROM planning.calendar_block WHERE workspace_id=$1 AND locked
            AND start_at='2026-12-17T08:00:00+03:30' AND version=2
            """, plan.Space));
    }
}
