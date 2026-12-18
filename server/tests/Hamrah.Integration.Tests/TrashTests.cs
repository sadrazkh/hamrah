using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task TrashRemovesPriorContentThenRestoresStableIdsAtHigherVersions()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var create = Make("CreateRecurringTask", new { title = "temporary-title", dueDate = "2035-10-10",
            dueTime = "09:00", timeZone = Zone, frequency = "daily", endsOn = "2035-10-11" });
        var before = await plan.Push(create);
        var trash = Make("TrashTask", new { calendarVersion = "1" }, create.EntityId, "1");
        var deleted = await plan.Push(trash);
        Assert.Equal("2", deleted.EntityVersion);
        Assert.Equal("2", (await plan.Push(trash)).Revision);
        Assert.Equal("1", (await plan.Push(create)).Revision);
        Assert.Empty(Kind(await plan.Records(), "task"));
        var history = await plan.Changes();
        Assert.DoesNotContain("temporary-title", history.GetRawText());
        var first = history.GetProperty("batches")[0].GetProperty("changes")[0];
        Assert.Equal("delete", first.GetProperty("action").GetString());
        Assert.False(first.TryGetProperty("value", out _));
        var page = await Stream(r => r.Trash(key, space, null, default));
        Assert.Equal("temporary-title", Assert.Single(page.Items).Title);
        Assert.Empty((await Stream(r => r.Trash(key, space, create.EntityId, default))).Items);
        var restore = Make("RestoreTask", new { }, create.EntityId, "2");
        var restored = await plan.Push(restore);
        Assert.Equal("3", restored.EntityVersion);
        Assert.Equal(before.ResultIds!.Order(), restored.ResultIds!.Order());
        var rows = await plan.Records();
        Assert.All(rows, row => Assert.Equal("3", row.GetProperty("version").GetString()));
        Assert.Equal(2, Kind(rows, "reminder").Length);
        Assert.Equal("conflict", (await plan.Push(trash with { OperationId = Guid.NewGuid() })).Status);
        Assert.Empty((await Stream(r => r.Trash(key, space, null, default))).Items);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TrashPurgeOrExpiryPreventsResurrectionAndPreservesLedger(bool early)
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var book = new Book(this, key, space, epoch);
        var cash = await book.Open("bank", "10000000");
        var food = await book.Open("expense");
        var purchase = Expense(cash, food);
        await book.Push(purchase);
        var create = CreateTask();
        await plan.Push(create);
        var trash = Make("TrashTask", new { calendarVersion = "1" }, create.EntityId, "1");
        Assert.Equal("accepted", (await plan.Push(trash)).Status);
        if (early)
        {
            var purge = Make("PurgeTask", new { }, create.EntityId, "2");
            Assert.Equal("accepted", (await plan.Push(purge)).Status);
        }
        else
        {
            await Sql("UPDATE planning.task_trash SET deleted_at=now()-interval '30 days' WHERE workspace_id=$1", space);
            Assert.Empty((await Stream(r => r.Trash(key, space, null, default))).Items);
            Assert.Equal("trash.expired", (await plan.Push(Make("RestoreTask", new { }, create.EntityId, "2"))).Code);
            await using var lifetime = root.CreateAsyncScope();
            await lifetime.ServiceProvider.GetRequiredService<ITrashRetention>().Sweep(default);
        }
        Assert.Equal(true, await Sql("SELECT bundle IS NULL FROM planning.task_trash WHERE workspace_id=$1", space));
        Assert.Equal("target.missing", (await plan.Push(Make("RestoreTask", new { }, create.EntityId, "2"))).Code);
        Assert.Equal("task.retired", (await plan.Push(create with { OperationId = Guid.NewGuid() })).Code);
        Assert.Equal(7500000m, await book.Balance(cash));
        Assert.Equal("3", (await book.Push(purchase)).Revision);
        Assert.Contains("2500000", (await plan.Changes()).GetRawText());
    }

    [Fact]
    public async Task TrashRedactsOnlyTheTaskSideOfOneMixedBatch()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var book = new Book(this, key, space, epoch);
        var cash = await book.Open("bank", "10000000");
        var category = await book.Open("expense");
        var task = CreateTask();
        var purchase = Expense(cash, category) with { OperationId = task.OperationId, EntityId = task.EntityId };
        await using var lifetime = root.CreateAsyncScope();
        var sp = lifetime.ServiceProvider;
        await sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
        {
            var (actor, member) = await sp.GetRequiredService<IAccounts>().Authorize(key, space, ct);
            var stream = sp.GetRequiredService<IStream>();
            var scope = await stream.Open(space, member, actor.DeviceId, ct);
            var finance = await sp.GetRequiredService<IFinance>().Apply(scope, purchase, false, ct);
            var schedule = await sp.GetRequiredService<IPlanning>().Apply(space, task, ct);
            Assert.Null(finance.Error);
            Assert.Null(schedule.Error);
            stream.Append(scope, task, new Effect([.. schedule.Changes, .. finance.Changes]));
        }, default);
        await plan.Push(Make("TrashTask", new { calendarVersion = "1" }, task.EntityId, "1"));
        await plan.Push(Make("PurgeTask", new { }, task.EntityId, "2"));
        var batch = (await plan.Changes()).GetProperty("batches")[2].GetProperty("changes").EnumerateArray().ToArray();
        Assert.Equal("delete", Assert.Single(Kind(batch, "task")).GetProperty("action").GetString());
        Assert.Equal("upsert", Assert.Single(Kind(batch, "entry")).GetProperty("action").GetString());
        Assert.Equal(2, Kind(batch, "posting").Length);
        Assert.Equal("3", (await plan.Push(task)).Revision);
        Assert.Empty(Kind(await plan.Records(), "task"));
        Assert.Equal(7500000m, await book.Balance(cash));
    }

    [Fact]
    public async Task TrashInvalidatesOpenSnapshotsAndProtectsLinkedAppointments()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var create = Make("CreateRecurringTask", new { title = "Series", dueDate = "2026-12-17",
            frequency = "daily", endsOn = "2027-04-04" });
        var slot = (await plan.Push(create)).ResultIds![2];
        var block = Appointment(8, slot);
        await plan.Push(block);
        Assert.Equal("task.active_blocks", (await plan.Push(Make("TrashTask", new { calendarVersion = "2" },
            create.EntityId, "1"))).Code);
        await plan.Push(Make("CancelBlock", new { }, block.EntityId, "1"));
        await plan.Records();
        Assert.Equal(1L, await Sql("SELECT count(*) FROM sync.snapshot_ticket WHERE workspace_id=$1", space));
        Assert.Equal("accepted", (await plan.Push(Make("TrashTask", new { calendarVersion = "3" },
            create.EntityId, "1"))).Status);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.snapshot_ticket WHERE workspace_id=$1", space));
        Assert.Equal(true, await Sql("SELECT occurrence_id IS NULL FROM planning.calendar_block WHERE id=$1", block.EntityId));
    }
}
