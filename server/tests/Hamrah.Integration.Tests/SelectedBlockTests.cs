using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneReviewedBlockPreservesSiblingAndReminderEvenAfterNewConflict(bool conflict)
    {
        var plan = await Plan();
        var task = await plan.Push(Make("CreateTask", new { title = "Call", dueDate = "2026-12-17",
            dueTime = "15:00", timeZone = Zone, reminderMinutes = 10 }));
        var block = Appointment(8, task.ResultIds![1]);
        var sibling = Appointment(10);
        await plan.Push(block);
        await plan.Push(sibling);
        var reminder = Assert.Single(Kind(await plan.Records(), "reminder")).GetRawText();
        var selected = Make("ProposeMoves", new { calendarVersion = "3", moves = new[] { Move(block.EntityId, 11) } });
        var other = Make("ProposeMoves", new { calendarVersion = "3", moves = new[] { Move(sibling.EntityId, 12) } });
        Assert.Equal("accepted", (await plan.Push(selected)).Status);
        Assert.Equal("accepted", (await plan.Push(other)).Status);
        if (conflict) Assert.Equal("accepted", (await plan.Push(Appointment(11))).Status);
        var apply = Approve(selected.EntityId, "3", block.EntityId);
        var result = await plan.Push(apply);
        if (conflict) Assert.Equal("calendar.changed", result.Code);
        else
        {
            Assert.Equal("accepted", result.Status);
            Assert.Equal("2", result.EntityVersion);
            Assert.Equal(selected.EntityId, result.EntityId);
            Assert.Contains(block.EntityId, result.ResultIds!);
            Assert.Equal(result.Revision, (await plan.Push(apply)).Revision);
        }
        var rows = await plan.Records();
        Assert.Equal(reminder, Assert.Single(Kind(rows, "reminder")).GetRawText());
        Assert.Equal("4", Assert.Single(Kind(rows, "calendar_state")).GetProperty("version").GetString());
        var blocks = Kind(rows, "block");
        var target = blocks.Single(x => x.GetProperty("id").GetGuid() == block.EntityId);
        Assert.Equal(conflict ? "1" : "2", target.GetProperty("version").GetString());
        Assert.Equal(DateTimeOffset.Parse(conflict ? "2026-12-17T08:00:00+03:30" : "2026-12-17T11:00:00+03:30"),
            target.GetProperty("value").GetProperty("startAt").GetDateTimeOffset());
        Assert.Equal("1", blocks.Single(x => x.GetProperty("id").GetGuid() == sibling.EntityId)
            .GetProperty("version").GetString());
        var previews = Kind(rows, "proposal");
        Assert.Equal(2, previews.Length);
        Assert.Equal("1", previews.Single(x => x.GetProperty("id").GetGuid() == other.EntityId)
            .GetProperty("version").GetString());
        Assert.Equal(2, Kind(rows, "proposed_move").Length);
    }
}
