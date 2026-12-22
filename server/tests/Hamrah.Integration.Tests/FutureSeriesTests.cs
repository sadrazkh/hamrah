using System.Text.Json;
using Hamrah.Contracts;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static Command SeriesPreview(Guid rule, string from, string policy = "clamp", string version = "1",
        string? time = "10:00", string zone = Zone, string frequency = "monthly")
    {
        var previewId = Guid.CreateVersion7();
        return new(previewId, rule, "PreviewFutureSeries", version, JsonSerializer.SerializeToElement(new
        {
            previewId, fromOriginalDay = from, frequency, monthPolicy = policy, dueTime = time, timeZone = zone
        }, Wire.Options));
    }

    private static Command ConfirmSeries(Command preview) => preview with
        { OperationId = Guid.CreateVersion7(), Type = "ApplyFutureSeries" };

    [Theory]
    [InlineData("clamp")]
    [InlineData("skip")]
    public async Task FutureSeriesPreservesExceptionsAndReplaysOneReviewedBatch(string monthPolicy)
    {
        var plan = await Plan();
        var create = Make("CreateRecurringTask", new { title = "Monthly", dueDate = "2024-09-21",
            dueTime = "09:00", timeZone = Zone, frequency = "monthly", endsOn = "2025-04-20" });
        var ids = (await plan.Push(create)).ResultIds!;
        var early = ids[2];
        var done = ids[4];
        var moved = ids[6];
        var custom = ids[8];
        Assert.Equal("accepted", (await plan.Push(Make("SetOccurrenceState", new { state = "done",
            changedAt = When }, done, "1"))).Status);
        Assert.Equal("accepted", (await plan.Push(Make("MoveOccurrence", new { plannedDate = "2024-11-22",
            plannedTime = "09:00", timeZone = Zone }, moved, "1"))).Status);
        Assert.Equal("accepted", (await plan.Push(Make("SetReminder", new { reminderMinutes = -1 }, custom, "1"))).Status);
        var before = await plan.Records();
        var view = SeriesPreview(ids[1], "2024-10-21", monthPolicy);
        var preview = await plan.Push(view);
        Assert.Equal("preview", preview.Status);
        Assert.Null(preview.Revision);
        var receipt = await plan.Push(view);
        Assert.Null(receipt.PreviewChanges);
        Assert.Equal(preview.SeriesReview!.ChangeDigest, receipt.SeriesReview!.ChangeDigest);
        Assert.Equal(JsonSerializer.Serialize(before), JsonSerializer.Serialize(await plan.Records()));
        var affected = preview.PreviewChanges!.Where(c => c.Kind == "occurrence").Select(c => c.Id);
        Assert.Equal(monthPolicy == "clamp" ? new[] { custom, ids[10], ids[12], ids[14], ids[16] }
            : [ids[10], ids[12], ids[14], ids[16]], affected);
        var confirm = ConfirmSeries(view);
        var commits = await Task.WhenAll(plan.Push(confirm), plan.Push(confirm));
        Assert.All(commits, outcome =>
        {
            Assert.Equal("accepted", outcome.Status);
            Assert.Equal("5", outcome.Revision);
            Assert.Equal(preview.ResultIds, outcome.ResultIds);
        });
        var after = await plan.Records();
        foreach (var id in new[] { early, done, moved, ids[3], ids[5], ids[7], ids[9] })
            Assert.Equal(before.Single(x => x.GetProperty("id").GetGuid() == id).GetRawText(),
                after.Single(x => x.GetProperty("id").GetGuid() == id).GetRawText());
        Assert.Equal(monthPolicy == "clamp" ? 8 : 5, Kind(after, "reminder").Length);
        var rule = Assert.Single(Kind(after, "recurrence")).GetProperty("value");
        Assert.Equal(31, rule.GetProperty("anchorDay").GetInt32());
        Assert.Equal("2024-09-21", rule.GetProperty("anchorDate").GetString());
        var last = Kind(after, "occurrence").Single(x => x.GetProperty("id").GetGuid() == ids[16]).GetProperty("value");
        Assert.Equal("2025-04-20", last.GetProperty("slotKey").GetString());
        Assert.Equal("10:00", last.GetProperty("plannedTime").GetString());
        Assert.Equal("conflict", (await plan.Push(SeriesPreview(ids[1], "2024-10-21"))).Status);
        Assert.Equal("series.review_changed", (await plan.Push(ConfirmSeries(view))).Code);
        Assert.Equal(5, (await plan.Changes()).GetProperty("batches").GetArrayLength());
    }

    [Fact]
    public async Task FutureSeriesRegeneratesFromAnchorAndRejectsChangedReviews()
    {
        var plan = await Plan();
        var ids = (await plan.Push(Make("CreateRecurringTask", new { title = "Annual", dueDate = "2024-09-21",
            frequency = "yearly", endsOn = "2025-04-20" }))).ResultIds!;
        var preview = SeriesPreview(ids[1], "2024-09-21");
        Assert.Equal("series.review_changed", (await plan.Push(ConfirmSeries(preview))).Code);
        var review = await plan.Push(preview);
        Assert.Equal("preview", review.Status);
        var changed = JsonSerializer.SerializeToElement(new { previewId = preview.OperationId,
            fromOriginalDay = "2024-09-21", frequency = "monthly", monthPolicy = "skip", dueTime = "10:00", timeZone = Zone });
        Assert.Equal("series.review_changed", (await plan.Push(ConfirmSeries(preview) with { Payload = changed })).Code);
        var commit = await plan.Push(ConfirmSeries(preview));
        Assert.Equal("accepted", commit.Status);
        Assert.Equal(review.ResultIds, commit.ResultIds);
        var expected = new[] { "2024-09-21", "2024-10-21", "2024-11-20", "2024-12-20",
            "2025-01-19", "2025-02-18", "2025-03-20", "2025-04-20" };
        Assert.Equal(expected, Kind(await plan.Records(), "occurrence")
            .Select(x => x.GetProperty("value").GetProperty("plannedDate").GetString()).Order());
        var off = SeriesPreview(ids[1], "2024-10-21", version: "2", time: null);
        Assert.Equal("preview", (await plan.Push(off)).Status);
        Assert.Equal("accepted", (await plan.Push(Make("SetReminder", new { reminderMinutes = 0 },
            ids[2], "2"))).Status);
        Assert.Equal("series.review_changed", (await plan.Push(ConfirmSeries(off))).Code);
        off = SeriesPreview(ids[1], "2024-10-21", version: "2", time: null);
        Assert.Equal("preview", (await plan.Push(off)).Status);
        Assert.Equal("accepted", (await plan.Push(ConfirmSeries(off))).Status);
        Assert.Single(Kind(await plan.Records(), "reminder"), x =>
            x.GetProperty("value").GetProperty("state").GetString() == "scheduled");
    }

    [Theory]
    [InlineData("2026-03-07", "2026-03-08", "02:30", "time.nonexistent")]
    [InlineData("2026-10-31", "2026-11-01", "01:30", "time.ambiguous")]
    public async Task FutureSeriesRejectsInvalidLaterLocalTimeAtomically(string dueDate, string endsOn,
        string time, string error)
    {
        var plan = await Plan();
        var ids = (await plan.Push(Make("CreateRecurringTask", new { title = "Daily", dueDate,
            frequency = "daily", endsOn }))).ResultIds!;
        var before = await plan.Records();
        var view = SeriesPreview(ids[1], dueDate, time: time, zone: "America/New_York", frequency: "daily");
        Assert.Equal(error, (await plan.Push(view)).Code);
        Assert.Equal("series.review_changed", (await plan.Push(ConfirmSeries(view))).Code);
        Assert.Equal(JsonSerializer.Serialize(before), JsonSerializer.Serialize(await plan.Records()));
    }

    [Fact]
    public async Task FutureSeriesCannotDropLinkedDeadlinesOrMoveThemBeforeBlocks()
    {
        var plan = await Plan();
        var ids = (await plan.Push(Make("CreateRecurringTask", new { title = "Tasks", dueDate = "2026-12-16",
            dueTime = "11:00", timeZone = Zone, frequency = "daily", endsOn = "2026-12-17" }))).ResultIds!;
        Assert.Equal("accepted", (await plan.Push(Appointment(9, ids[4]))).Status);
        var before = await plan.Records();
        var earlier = SeriesPreview(ids[1], "2026-12-16", time: "09:30", frequency: "daily");
        Assert.Equal("block.deadline", (await plan.Push(earlier)).Code);
        var drop = SeriesPreview(ids[1], "2026-12-16", frequency: "weekly");
        Assert.Equal("task.active_blocks", (await plan.Push(drop)).Code);
        Assert.Equal(JsonSerializer.Serialize(before), JsonSerializer.Serialize(await plan.Records()));
    }
}
