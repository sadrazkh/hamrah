using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static object PrivateContent(string body) => new
    {
        title = "hidden-title", day = "2026-03-16", body, tags = new[] { "hidden-tag" }, hidden = true
    };

    [Fact]
    public async Task PrivateWritingKeepsCompetingHeadsAndIndependentChecklistVersions()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var ids = new[] { Guid.NewGuid(), Guid.NewGuid() };
        var create = Make("writing.create", new
        {
            content = PrivateContent("hidden-original"),
            items = ids.Select(itemId => new { itemId, text = "hidden-item", done = false })
        });
        var id = create.EntityId;
        async Task<WritingRecord> Read()
        {
            var page = await Stream(r => r.Writing(key, space, epoch, null, null, default));
            return Assert.Single(JsonSerializer.SerializeToElement(page, Wire.Options)
                .Deserialize<WritingPage>(Wire.Options)!.Items);
        }
        Assert.Equal("1", (await plan.Push(create)).EntityVersion);
        var edits = new[] { "hidden-one", "hidden-two" }.Select(body =>
            Make("writing.edit", new { content = PrivateContent(body) }, id, "1")).ToArray();
        Assert.All(await Task.WhenAll(edits.Select(plan.Push)), x => Assert.Equal("accepted", x.Status));
        await plan.Push(edits[1]);
        var heads = (await Read()).Heads!;
        Assert.Equal(new[] { "hidden-one", "hidden-two" }, heads.Select(h => h.GetProperty("body").GetString()).Order());
        var resolve = Make("writing.resolve", new { content = PrivateContent("hidden-final") }, id, "2");
        Assert.Equal("conflict", (await plan.Push(resolve)).Status);
        Assert.Equal("4", (await plan.Push(resolve with { OperationId = Guid.NewGuid(), BaseVersion = "3" })).EntityVersion);
        foreach (var itemId in ids)
            Assert.Equal("accepted", (await plan.Push(Make("writing.check",
                new { itemId, itemVersion = "1", done = true }, id, "4"))).Status);
        Assert.All((await Read()).Items!, item => Assert.True(item.Done));
        Assert.Equal("conflict", (await plan.Push(Make("writing.check",
            new { itemId = ids[0], itemVersion = "1", done = false }, id, "6"))).Status);
        Assert.Equal(403, (await Assert.ThrowsAsync<ApiFault>(() =>
            Stream(r => r.Writing(key, Guid.NewGuid(), epoch, null, null, default)))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiFault>(() =>
            Stream(r => r.Writing(key, space, epoch, null, 1, default)))).Status);
        Assert.DoesNotContain("hidden-", JsonSerializer.Serialize(await plan.Records()));
        Assert.Empty(Kind(await plan.Records(), "writing_revision"));
        Assert.DoesNotContain("hidden-", (await plan.Changes()).GetRawText());
        Assert.DoesNotContain("hidden-", JsonSerializer.Serialize(
            await Stream(r => r.Receipt(key, space, create.OperationId, default))));
        Assert.Equal("7", (await plan.Push(Make("writing.trash", new { }, id, "6"))).EntityVersion);
        Assert.Null((await Read()).Heads);
        Assert.Equal("8", (await plan.Push(Make("writing.restore", new { }, id, "7"))).EntityVersion);
        Assert.Equal("hidden-final", Assert.Single((await Read()).Heads!).GetProperty("body").GetString());
        Assert.Equal("conflict", (await plan.Push(edits[0] with { OperationId = Guid.NewGuid() })).Status);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WritingExpiryAndExplicitPurgeLeaveOnlyRetiredIdentity(bool early)
    {
        var plan = await Plan();
        var create = Make("writing.create", new { content = PrivateContent("hidden"), items = Array.Empty<object>() });
        Assert.Equal("accepted", (await plan.Push(create)).Status);
        Assert.Equal("accepted", (await plan.Push(Make("writing.trash", new { }, create.EntityId, "1"))).Status);
        if (early)
            Assert.Equal("accepted", (await plan.Push(Make("writing.purge", new { }, create.EntityId, "2"))).Status);
        else
            await Sql("UPDATE planning.note SET deleted_at=now()-interval '30 days' WHERE workspace_id=$1", plan.Space);
        Assert.Equal("writing.gone", (await plan.Push(Make("writing.restore", new { }, create.EntityId, "2"))).Code);
        await using var lifetime = root.CreateAsyncScope();
        await lifetime.ServiceProvider.GetRequiredService<ITrashRetention>().Sweep(default);
        Assert.Equal(true, await Sql("SELECT bundle IS NULL FROM planning.note WHERE workspace_id=$1", plan.Space));
        Assert.Equal("writing.gone", (await plan.Push(create with { OperationId = Guid.NewGuid() })).Code);
        Assert.Equal("1", (await plan.Push(create)).EntityVersion);
    }
}
