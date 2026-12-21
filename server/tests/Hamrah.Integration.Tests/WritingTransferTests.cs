using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static Command PrivateEntry(string title = "SyntheticPrivateTitle") =>
        Make("writing.create", new
        {
            content = new { title, day = "2026-03-21", body = "SyntheticPrivateBody", tags = new[] { "PrivateTag" }, hidden = true },
            items = new[] { new { itemId = Guid.CreateVersion7(), text = "PrivateCheck", done = false } }
        });

    private static async Task<GuestReview> ReviewWriting(GuestClient g, Command[] source,
        bool consent = true, int? version = 1)
    {
        var space = Guid.CreateVersion7();
        var items = source.Select(c => new GuestItem(c.EntityId, "journal", "1", GuestDigests.Item(c))).ToArray();
        var digest = GuestDigests.Source(space, items, consent);
        var plan = await g.Send("preview", new GuestPreview(g.Plan.Space, g.Epoch, space, digest, items, consent, version));
        Assert.DoesNotContain("PrivateBody", plan.GetRawText());
        Assert.All(plan.GetProperty("items").EnumerateArray(), i =>
            Assert.Equal(consent && version == 1 ? "new" : "blocked", i.GetProperty("classification").GetString()));
        return new(plan.GetProperty("importId").GetGuid(), plan.GetProperty("reviewDigest").GetString()!,
            digest, source, source.Select(c => c.EntityId).ToArray());
    }

    private static string PrivatePath(GuestClient g) =>
        $"/v1/sync/writing?workspaceId={g.Plan.Space}&epoch={g.Epoch}&writingVersion=1";

    [Fact]
    public Task WritingTransferRequiresSeparateConsentAndNeverStagesPrivateBodies() => WithGuest(async g =>
    {
        var cmd = PrivateEntry();
        foreach (var blocked in new[] { await ReviewWriting(g, [cmd], false), await ReviewWriting(g, [cmd], true, null) })
        {
            using var refused = await g.Http.PostAsJsonAsync("approve", blocked.Approval());
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        }
        var invalid = PrivateEntry(" ");
        var review = await ReviewWriting(g, [cmd, invalid]);
        await g.Send("approve", review.Approval());
        using var early = await g.Http.PostAsJsonAsync("chunks", review.Part(0));
        Assert.Equal(HttpStatusCode.BadRequest, early.StatusCode);
        var uploads = review.Source.Select(c => new GuestUpload(c.EntityId, c)).ToArray();
        using var failed = await g.Http.PostAsJsonAsync("chunks",
            new GuestChunk(review.ImportId, review.ReviewDigest, "0", true, uploads));
        Assert.Equal(HttpStatusCode.Conflict, failed.StatusCode);
        Assert.Empty((await g.Http.GetFromJsonAsync<JsonElement>(PrivatePath(g))).GetProperty("items").EnumerateArray());
        Assert.Empty((await g.Plan.Changes()).GetProperty("batches").EnumerateArray());
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.guest_session WHERE id=$1 AND staging IS NOT NULL", review.ImportId));
    });

    [Fact]
    public Task WritingTransferChecksHeadAndReplaysWithoutPublicBodies() => WithGuest(async g =>
    {
        var cmd = PrivateEntry();
        var stale = await ReviewWriting(g, [cmd]);
        var current = await ReviewWriting(g, [cmd]);
        await g.Send("approve", stale.Approval());
        await g.Send("approve", current.Approval());
        for (var i = 0; i < 2; i++)
            CheckTransfer(await g.Send("chunks", current.Part(0)), current, "completed", "1");
        using var changed = await g.Http.PostAsJsonAsync("chunks", stale.Part(0));
        Assert.Equal(HttpStatusCode.Conflict, changed.StatusCode);
        var page = await g.Http.GetFromJsonAsync<JsonElement>(PrivatePath(g));
        Assert.Equal("1", page.GetProperty("revision").GetString());
        var record = Assert.Single(page.GetProperty("items").EnumerateArray());
        Assert.Equal(cmd.EntityId, record.GetProperty("id").GetGuid());
        Assert.Contains("SyntheticPrivateBody", record.GetRawText());
        Assert.Empty(await g.Plan.Records());
        var delta = await g.Plan.Changes();
        var receipt = await g.Http.GetStringAsync($"/v1/sync/receipts/{cmd.OperationId}?workspaceId={g.Plan.Space}");
        Assert.Contains("writing_revision", delta.GetRawText());
        foreach (var text in new[] { "SyntheticPrivateTitle", "SyntheticPrivateBody", "PrivateCheck", "PrivateTag", "2026-03-21" })
            Assert.DoesNotContain(text, delta.GetRawText() + receipt);
        using var interrupted = await g.Http.GetAsync(PrivatePath(g) + $"&after={cmd.EntityId}&revision=0");
        Assert.Equal(HttpStatusCode.Conflict, interrupted.StatusCode);
    });

    [Fact]
    public Task WritingHttpRequiresVersionAndOwner() => WithGuest(async g =>
    {
        var command = PrivateEntry();
        var input = new Push(1, g.Plan.Space, g.Epoch, [command]);
        using var refused = await g.Http.PostAsJsonAsync("/v1/sync/push", input);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var result = await g.Send("/v1/sync/push", input with { WritingVersion = 1 });
        Assert.Equal("accepted", result.GetProperty("results")[0].GetProperty("status").GetString());
        using var denied = await g.Http.GetAsync(PrivatePath(g).Replace(g.Plan.Space.ToString(), Guid.NewGuid().ToString()));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using var old = await g.Http.GetAsync(PrivatePath(g).Replace("writingVersion=1", "writingVersion=2"));
        Assert.Equal(HttpStatusCode.BadRequest, old.StatusCode);
    });
}
