using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class GuestDigestTests
{
    [Fact]
    public void GuestTransferDigestMatchesSharedUtf8Manifest()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "guest-digests.json")));
        var preview = fixture.RootElement.GetProperty("preview").Deserialize<GuestPreview>(Wire.Options)!;
        var commands = fixture.RootElement.GetProperty("commands").Deserialize<Command[]>(Wire.Options)!;
        Assert.Equal(commands.Length, preview.Items.Length);
        for (var i = 0; i < commands.Length; i++)
            Assert.Equal(preview.Items[i].Digest, GuestDigests.Item(commands[i]));
        Assert.Equal(preview.SourceDigest, GuestDigests.Source(preview.SourceSpaceId, preview.Items, false));
        Assert.NotEqual(preview.SourceDigest, GuestDigests.Source(preview.SourceSpaceId, preview.Items.Reverse().ToArray(), false));
    }
}

public sealed partial class DatabaseTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public Task GuestTransferExpiryPurgesStagingOnReadOrSweep(bool sweep) => WithGuest(async g =>
    {
        var review = await g.StageFirst();
        await Sql("UPDATE access.guest_session SET expires_at=now()-interval '1 minute' WHERE id=$1", review.ImportId);
        if (sweep)
        {
            await using var service = root.CreateAsyncScope();
            await service.ServiceProvider.GetRequiredService<IGuestStore>().Expire(default);
            Assert.Equal(true, await Sql("SELECT staging IS NULL FROM access.guest_session WHERE id=$1", review.ImportId));
        }
        var state = await g.Status(review);
        Assert.Equal("expired", state.GetProperty("state").GetString());
        Assert.Equal(true, await Sql("SELECT staging IS NULL FROM access.guest_session WHERE id=$1", review.ImportId));
        using var late = await g.Http.PostAsJsonAsync("chunks", review.Part(1));
        Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);
        Assert.Empty(await g.Plan.Records());
    });

    [Fact]
    public Task GuestTransferNeverOffersPurgedIdsAsNew() => WithGuest(async g =>
    {
        var task = CreateTask();
        await g.Plan.Push(task);
        await g.Plan.Push(Make("TrashTask", new { calendarVersion = "1" }, task.EntityId, "1"));
        await g.Plan.Push(Make("PurgeTask", new { }, task.EntityId, "2"));
        var review = await g.Preview(Guid.CreateVersion7(), [task], ["task"], ["conflict"]);
        using var rejected = await g.Http.PostAsJsonAsync("approve", review.Approval("merge", "create"));
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);
    });

    [Fact]
    public Task GuestTransferRequiresMergeForRestoredDataEvenAtZeroRevision() => WithGuest(async g =>
    {
        var cash = Make("CreateAccount", new { name = "Wallet", currency = "IRR", kind = "cash" });
        Assert.Equal("accepted", (await g.Plan.Push(cash)).Status);
        var epoch = (Guid)(await Sql("UPDATE sync.sync_head SET revision=0, epoch=uuidv7() WHERE workspace_id=$1 RETURNING epoch",
            g.Plan.Space))!;
        var restored = g with { Epoch = epoch };
        var review = await restored.Preview();
        using var rejected = await g.Http.PostAsJsonAsync("approve", review.Approval());
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);
        CheckTransfer(await g.Send("approve", review.Approval("merge")), review, "approved", "0");
    });

    [Fact]
    public Task GuestTransferConcurrentFinalRepliesCommitOnce() => WithGuest(async g =>
    {
        var review = await g.StageFirst();
        var replies = await Task.WhenAll(g.Send("chunks", review.Part(1)), g.Send("chunks", review.Part(1)));
        Assert.All(replies, result => CheckTransfer(result, review, "completed", "2"));
        Assert.Equal(2, Kind(await g.Plan.Records(), "task").Length);
        Assert.Equal(2, (await g.Plan.Changes()).GetProperty("batches").GetArrayLength());
        Assert.Equal(true, await Sql("SELECT staging IS NULL FROM access.guest_session WHERE id=$1", review.ImportId));
    });

    [Fact]
    public Task GuestTransferBalanceWarningRollsBackEarlierTaskAndAccounts() => WithGuest(async g =>
    {
        var cash = Make("CreateAccount", new { name = "Wallet", kind = "cash", currency = "IRR" });
        var food = Make("CreateAccount", new { name = "Food", kind = "expense", currency = "IRR" });
        var expense = Make("RecordExpense", new { accountId = cash.EntityId, categoryId = food.EntityId,
            amount = "2500000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var review = await g.Preview(Guid.CreateVersion7(), [CreateTask(), cash, food, expense],
            ["task", "ledger_account", "category", "entry"], ["new", "new", "new", "new"]);
        await g.Send("approve", review.Approval());
        for (var i = 0; i < 3; i++) await g.Send("chunks", review.Part(i));
        using var refused = await g.Http.PostAsJsonAsync("chunks", review.Part(3));
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        var problem = await refused.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("guest.balance_review", problem.GetProperty("code").GetString());
        Assert.Empty(await g.Plan.Records());
        Assert.Empty((await g.Plan.Changes()).GetProperty("batches").EnumerateArray());
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.guest_link WHERE workspace_id=$1", g.Plan.Space));
        CheckTransfer(await g.Status(review), review, "staged", "3");
        Assert.Equal(expense.EntityId, problem.GetProperty("sourceId").GetGuid());
        Assert.Equal("balance.unknown", problem.GetProperty("warning").GetProperty("code").GetString());
        var proof = problem.GetProperty("reviewToken").GetString();
        var final = JsonSerializer.SerializeToElement(review.Part(3), Wire.Options).Deserialize<GuestChunk>(Wire.Options)!;
        var accept = final with { BalanceReview = proof };
        using var altered = await g.Http.PostAsJsonAsync("chunks", accept with
        {
            Items = [new(expense.EntityId, expense with { OperationId = Guid.CreateVersion7() })]
        });
        Assert.Equal(HttpStatusCode.Conflict, altered.StatusCode);
        Assert.Empty(await g.Plan.Records());
        CheckTransfer(await g.Send("chunks", accept), review, "completed", "4");
        CheckTransfer(await g.Send("chunks", accept), review, "completed", "4");
        Assert.Single(Kind(await g.Plan.Records(), "entry"));
    });

    [Fact]
    public Task GuestTransferMultipleWarningsRequireSeparateConfirmation() => WithGuest(async g =>
    {
        var cash = Make("CreateAccount", new { name = "Wallet", kind = "cash", currency = "IRR",
            openingAmount = "0", openingDate = "2024-01-01" });
        var food = Make("CreateAccount", new { name = "Food", kind = "expense", currency = "IRR" });
        Command Purchase() => Make("RecordExpense", new { accountId = cash.EntityId, categoryId = food.EntityId,
            amount = "32000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var terms = new[] { cash, food, Purchase(), Purchase() };
        var review = await g.Preview(Guid.CreateVersion7(), terms, ["ledger_account","category","entry","entry"],
            ["new","new","new","new"]);
        await g.Send("approve", review.Approval());
        var part = new GuestChunk(review.ImportId, review.ReviewDigest, "0", true,
            terms.Select(c => new GuestUpload(c.EntityId, c)).ToArray());
        foreach (var expense in terms.Skip(2))
        {
            using var refused = await g.Http.PostAsJsonAsync("chunks", part);
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            var problem = await refused.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("balance.negative", problem.GetProperty("warning").GetProperty("code").GetString());
            Assert.Equal(expense.EntityId, problem.GetProperty("sourceId").GetGuid());
            Assert.Empty(await g.Plan.Records());
            part = part with { BalanceReview = problem.GetProperty("reviewToken").GetString() };
        }
        CheckTransfer(await g.Send("chunks", part), review, "completed", "1");
        Assert.Equal(2, Kind(await g.Plan.Records(), "entry").Length);
    });

    [Fact]
    public Task GuestTransferBlockedPolicyIsNeverAReviewableWarning() => WithGuest(async g =>
    {
        var cash = Make("CreateAccount", new { name = "Wallet", kind = "cash", currency = "IRR",
            unknownPolicy = "block" });
        var food = Make("CreateAccount", new { name = "Food", kind = "expense", currency = "IRR" });
        var expense = Make("RecordExpense", new { accountId = cash.EntityId, categoryId = food.EntityId,
            amount = "32000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var terms = new[] { cash, food, expense };
        var review = await g.Preview(Guid.CreateVersion7(), terms, ["ledger_account","category","entry"],
            ["new","new","new"]);
        await g.Send("approve", review.Approval());
        var part = new GuestChunk(review.ImportId, review.ReviewDigest, "0", true,
            terms.Select(c => new GuestUpload(c.EntityId, c)).ToArray());
        using var refused = await g.Http.PostAsJsonAsync("chunks", part);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        var problem = await refused.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(problem.TryGetProperty("reviewToken", out _));
        Assert.Empty(await g.Plan.Records());
    });
}
