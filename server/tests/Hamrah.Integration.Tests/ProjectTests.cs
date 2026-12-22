using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task ProjectArchiveRetainsCompletedTaskAndSingleSourceHistory()
    {
        var plan = await Plan();
        var project = Make("CreateProject", new { title = "Read", startsOn = "2028-01-01", dueOn = "2028-05-01" });
        var pid = project.EntityId;
        Assert.Equal("accepted", (await plan.Push(project)).Status);
        var task = CreateTask();
        var slot = (await plan.Push(task)).ResultIds![1];
        var link = Make("SetTaskProject", new { projectId = pid, projectVersion = "1" }, task.EntityId, "1");
        Assert.Equal("accepted", (await plan.Push(link)).Status);
        Assert.Equal("conflict", (await plan.Push(link with { OperationId = Guid.CreateVersion7() })).Status);
        Assert.Equal("accepted", (await plan.Push(Make("SetOccurrenceState", new { state = "done", changedAt = When },
            slot, "1"))).Status);
        var manual = Make("CreateGoal", new { projectId = pid, projectVersion = "1", title = "Books",
            source = "manual", target = "5", unit = "books" });
        var finance = Make("CreateGoal", new { projectId = pid, projectVersion = "1", title = "Savings",
            source = "finance", target = "2500000", unit = "IRR" });
        Assert.Equal("accepted", (await plan.Push(manual)).Status);
        Assert.Equal("accepted", (await plan.Push(finance)).Status);
        var delta = new { delta = "2", milestoneDay = "2028-01-10" };
        var log = Make("LogGoalProgress", delta, manual.EntityId, "1");
        var receipt = await plan.Push(log);
        Assert.Equal("2", receipt.EntityVersion);
        Assert.Equal(receipt.Revision, (await plan.Push(log)).Revision);
        Assert.Equal("conflict", (await plan.Push(Make("LogGoalProgress", delta, manual.EntityId, "1"))).Status);
        Assert.Equal("goal.finance_only", (await plan.Push(Make("LogGoalProgress", delta, finance.EntityId, "1"))).Code);
        Assert.Equal("accepted", (await plan.Push(Make("ArchiveProject", new { }, pid, "1"))).Status);
        Assert.Equal("project.archived", (await plan.Push(Make("LogGoalProgress", delta, manual.EntityId, "2"))).Code);
        Assert.Equal("project.archived", (await plan.Push(Make("SetTaskProject", new { unlink = true }, task.EntityId, "3"))).Code);
        var rows = await plan.Records();
        var linked = Assert.Single(Kind(rows, "task")).GetProperty("value");
        Assert.Equal(pid, linked.GetProperty("projectId").GetGuid());
        Assert.Equal("done", linked.GetProperty("state").GetString());
        Assert.Equal("archived", Assert.Single(Kind(rows, "project")).GetProperty("value").GetProperty("state").GetString());
        Assert.Equal("2", Assert.Single(Kind(rows, "goal_progress")).GetProperty("value").GetProperty("delta").GetString());
        var goals = Kind(rows, "goal").Select(g => g.GetProperty("value")).ToArray();
        Assert.Equal("2", goals.Single(g => g.GetProperty("source").GetString() == "manual").GetProperty("manualTotal").GetString());
        Assert.False(goals.Single(g => g.GetProperty("source").GetString() == "finance").TryGetProperty("manualTotal", out _));
        var changes = (await plan.Changes()).GetProperty("batches").EnumerateArray()
            .SelectMany(b => b.GetProperty("changes").EnumerateArray()).ToArray();
        Assert.Single(Kind(changes, "goal_progress"));
        await using var scope = root.CreateAsyncScope();
        var planning = scope.ServiceProvider.GetRequiredService<IPlanning>();
        var match = await planning.FindGoal(plan.Space, finance.EntityId, default);
        Assert.Equal(new GoalReference(finance.EntityId, pid, "finance", 2500000, "IRR", 1, true), match);
        Assert.Null(await planning.FindGoal(Guid.NewGuid(), finance.EntityId, default));
    }

    [Fact]
    public async Task ProjectBoundaryAndTrashRoundTrip()
    {
        var plan = await Plan();
        var second = $"{Guid.NewGuid():N}@example.invalid";
        await Run(a => a.Request(new(second, "register"), default));
        await Run(a => a.Complete(new(second, "register", mail.Code, password), default));
        var login = await Call(a => a.Login(new(second, password, "android"), default));
        var key = new Credential("android", login.AccessToken);
        var space = Assert.Single(login.Actor.WorkspaceIds);
        var image = System.Text.Json.JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(key, space, null, default)), Wire.Options);
        var other = new Planner(this, key, space, image.GetProperty("epoch").GetGuid(),
            image.GetProperty("finalCursor").GetString()!);
        var project = Make("CreateProject", new { title = "Private" });
        Assert.Equal("accepted", (await other.Push(project)).Status);
        var task = CreateTask();
        await plan.Push(task);
        var link = Make("SetTaskProject", new { projectId = project.EntityId, projectVersion = "1" }, task.EntityId, "1");
        Assert.Equal("target.missing", (await plan.Push(link)).Code);
        Assert.Equal("target.missing", (await other.Push(link)).Code);
        Assert.Equal("accepted", (await plan.Push(project with { OperationId = Guid.CreateVersion7() })).Status);
        Assert.Equal("accepted", (await plan.Push(link with { OperationId = Guid.CreateVersion7() })).Status);
        var trash = Make("TrashTask", new { calendarVersion = "1" }, task.EntityId, "2");
        Assert.Equal("accepted", (await plan.Push(trash)).Status);
        Assert.Empty(Kind(await plan.Records(), "task"));
        Assert.DoesNotContain("projectId", (await plan.Changes()).GetRawText());
        Assert.Equal("accepted", (await plan.Push(Make("RestoreTask", new { }, task.EntityId, "3"))).Status);
        Assert.Equal(project.EntityId, Assert.Single(Kind(await plan.Records(), "task"))
            .GetProperty("value").GetProperty("projectId").GetGuid());
        Assert.Empty(Kind(await other.Records(), "task"));
    }

    [Fact]
    public async Task ProjectRejectsInvalidInputAndKeepsStandaloneGoalsVersioned()
    {
        var plan = await Plan();
        Assert.Equal("rejected", (await plan.Push(Make("CreateProject",
            new { title = "Dates", startsOn = "2028-06-02", dueOn = "2028-06-01" }))).Status);
        var goal = Make("CreateGoal", new { title = "Count", source = "manual", unit = "items", target = "5" });
        Assert.Equal("accepted", (await plan.Push(goal)).Status);
        foreach (var bad in new[] { "0", "-1", "01", "1.5" })
            Assert.Equal("rejected", (await plan.Push(Make("LogGoalProgress",
                new { delta = bad, milestoneDay = "2028-01-01" }, goal.EntityId, "1"))).Status);
        Assert.Empty(Kind(await plan.Records(), "goal_progress"));
        Assert.Equal("1", Assert.Single(Kind(await plan.Records(), "goal")).GetProperty("version").GetString());
    }
}
