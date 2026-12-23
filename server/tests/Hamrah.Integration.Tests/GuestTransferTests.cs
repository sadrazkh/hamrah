using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed record GuestReview(Guid ImportId, string ReviewDigest, string SourceDigest,
        Command[] Source, Guid[] Targets)
    {
        public object Approval(string mode = "transfer", params string[] actions) => new
        {
            ImportId, ReviewDigest, SourceDigest, mode,
            decisions = Source.Select((command, i) => new
                { sourceId = command.EntityId, action = actions.Length == 0 ? "create" : actions[i], targetId = Targets[i] })
        };

        public object Part(int i, Command? replacement = null, int? partNumber = null) => new
        {
            ImportId, ReviewDigest, part = (partNumber ?? i).ToString(), final = i == Source.Length - 1,
            items = new[]
            {
                new
                {
                    sourceId = Source[i].EntityId,
                    command = (replacement ?? Source[i]) with { EntityId = Targets[i] }
                }
            }
        };
    }

    private sealed record GuestClient(HttpClient Http, Planner Plan, Guid Epoch)
    {
        public async Task<JsonElement> Send(string route, object body)
        {
            using var response = await Http.PostAsJsonAsync(route, body);
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }

        public Task<GuestReview> Preview(bool blocked = false)
        {
            var space = Guid.CreateVersion7();
            if (blocked) return Preview(space, [CreateTask()], ["journal"], ["blocked"]);
            return Preview(space, [CreateTask(), Make("CreateTask",
                new { title = "تماس با سارا", dueDate = "2027-01-03", dueTime = "11:00", timeZone = Zone })],
                ["task", "task"], ["new", "new"]);
        }

        public async Task<GuestReview> Preview(Guid sourceSpaceId, Command[] source, string[] kinds, string[] expected)
        {
            var items = source.Select((c, i) => new GuestItem(c.EntityId, kinds[i],
                "1", GuestDigests.Item(c))).ToArray();
            var sourceDigest = GuestDigests.Source(sourceSpaceId, items, false);
            var result = await Send("preview", new
            {
                workspaceId = Plan.Space, Epoch, sourceSpaceId, sourceDigest, items, includePrivate = false
            });
            if (expected.All(x => x == "new")) Assert.Equal("0", result.GetProperty("revision").GetString());
            var rows = result.GetProperty("items").EnumerateArray().ToArray();
            Assert.Equal(source.Length, rows.Length);
            var targets = source.Select((c, i) =>
            {
                var row = Assert.Single(rows, r => r.GetProperty("sourceId").GetGuid() == c.EntityId);
                Assert.Equal(expected[i], row.GetProperty("classification").GetString());
                return row.GetProperty("targetId").GetGuid();
            }).ToArray();
            return new(result.GetProperty("importId").GetGuid(), result.GetProperty("reviewDigest").GetString()!,
                sourceDigest, source, targets);
        }

        public Task<JsonElement> Status(GuestReview review) =>
            Http.GetFromJsonAsync<JsonElement>(review.ImportId.ToString());

        public async Task<GuestReview> StageFirst()
        {
            var review = await Preview();
            CheckTransfer(await Send("approve", review.Approval()), review, "approved", "0");
            CheckTransfer(await Send("chunks", review.Part(0)), review, "staged", "1");
            Assert.Empty(await Plan.Records());
            return review;
        }
    }

    private async Task WithGuest(Func<GuestClient, Task> test)
    {
        var (key, space, epoch, cursor) = await StartStream();
        await using var app = await StartHost();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/guest/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        http.DefaultRequestHeaders.Authorization = new("Bearer", key.Secret);
        await test(new GuestClient(http, new Planner(this, key, space, epoch, cursor), epoch));
    }

    private static void CheckTransfer(JsonElement result, GuestReview review, string state, string next)
    {
        Assert.Equal(review.ImportId, result.GetProperty("importId").GetGuid());
        Assert.Equal(state, result.GetProperty("state").GetString());
        Assert.Equal(next, result.GetProperty("nextPart").GetString());
        var mappings = result.GetProperty("mappings").EnumerateArray();
        Assert.Equal(review.Targets.Order(), mappings.Select(m => m.GetProperty("targetId").GetGuid()).Order());
    }

    [Fact]
    public Task GuestTransferRejectsUploadBeforeApproval() => WithGuest(async g =>
    {
        var review = await g.Preview();
        using var early = await g.Http.PostAsJsonAsync("chunks", review.Part(0));
        Assert.Equal(HttpStatusCode.Conflict, early.StatusCode);
        Assert.Empty(await g.Plan.Records());
    });

    [Fact]
    public Task GuestTransferRefusesPartReplayWithAnotherOperationId() => WithGuest(async g =>
    {
        var review = await g.StageFirst();
        var changed = review.Source[0] with { OperationId = Guid.CreateVersion7() };
        // The manifest still matches. The staged part itself must match as well.
        Assert.Equal(GuestDigests.Item(review.Source[0]), GuestDigests.Item(changed));
        using var replay = await g.Http.PostAsJsonAsync("chunks", review.Part(0, changed));
        Assert.Equal(HttpStatusCode.Conflict, replay.StatusCode);
        Assert.Empty(await g.Plan.Records());
    });

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public Task GuestTransferMergeLinksOnlyIdenticalSourcesAndCreatesNewSelection(bool edited) => WithGuest(async g =>
    {
        var sourceSpace = Guid.CreateVersion7();
        var original = CreateTask();
        var first = await g.Preview(sourceSpace, [original], ["task"], ["new"]);
        await g.Send("approve", first.Approval());
        CheckTransfer(await g.Send("chunks", first.Part(0)), first, "completed", "1");

        var existing = edited
            ? Make("CreateTask", new { title = "Changed locally", dueDate = "2027-01-02", timeZone = Zone },
                original.EntityId)
            : original with { OperationId = Guid.CreateVersion7() };
        var extra = Make("CreateTask", new { title = "Read", dueDate = "2027-01-04", timeZone = Zone });
        var merge = await g.Preview(sourceSpace, [existing, extra], ["task", "task"],
            [edited ? "conflict" : "possibleDuplicate", "new"]);
        Assert.Equal(first.Targets[0], merge.Targets[0]);
        var approval = merge.Approval("merge", "link", "create");
        if (edited)
        {
            using var refused = await g.Http.PostAsJsonAsync("approve", approval);
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            Assert.Single(Kind(await g.Plan.Records(), "task"));
            return;
        }

        CheckTransfer(await g.Send("approve", approval), merge, "approved", "0");
        CheckTransfer(await g.Send("chunks", merge.Part(1, partNumber: 0)), merge, "completed", "1");
        var rows = await g.Plan.Records();
        Assert.Equal(merge.Targets.Order(), Kind(rows, "task").Select(t => t.GetProperty("id").GetGuid()).Order());
        Assert.Equal(2, Kind(rows, "occurrence").Length);
        using var linked = await g.Http.GetAsync($"../sync/receipts/{existing.OperationId}?workspaceId={g.Plan.Space}");
        Assert.Equal(HttpStatusCode.NotFound, linked.StatusCode);
    });

    [Fact]
    public Task GuestTransferPostsExpenseOnceAgainstImportedAccountAndCategory() => WithGuest(async g =>
    {
        var cash = Make("CreateAccount", new { name = "Wallet", kind = "cash", currency = "IRR",
            openingAmount = "10000000", openingDate = "2025-01-01" });
        var food = Make("CreateAccount", new { name = "Food", kind = "expense", currency = "IRR" });
        var expense = Make("RecordExpense", new { accountId = cash.EntityId, categoryId = food.EntityId,
            amount = "2500000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var review = await g.Preview(Guid.CreateVersion7(), [cash, food, expense],
            ["ledger_account", "category", "entry"], ["new", "new", "new"]);
        await g.Send("approve", review.Approval());
        await g.Send("chunks", review.Part(0));
        await g.Send("chunks", review.Part(1));
        Assert.Empty(await g.Plan.Records());
        CheckTransfer(await g.Send("chunks", review.Part(2)), review, "completed", "3");
        CheckTransfer(await g.Send("chunks", review.Part(2)), review, "completed", "3");
        var rows = await g.Plan.Records();
        var category = Assert.Single(Kind(rows, "category"));
        Assert.Equal(review.Targets[1], category.GetProperty("id").GetGuid());
        var backing = category.GetProperty("value").GetProperty("accountId").GetGuid();
        var purchase = Assert.Single(Kind(rows, "entry"),
            e => e.GetProperty("value").GetProperty("kind").GetString() == "expense");
        Assert.Equal(review.Targets[2], purchase.GetProperty("id").GetGuid());
        var lines = Kind(rows, "posting").Select(p => p.GetProperty("value"))
            .Where(p => p.GetProperty("entryId").GetGuid() == review.Targets[2]).ToArray();
        Assert.Equal(2, lines.Length);
        Assert.All(lines, line => Assert.Equal("2500000", line.GetProperty("amount").GetString()));
        Assert.Equal(review.Targets[0], Assert.Single(lines, p => p.GetProperty("side").GetString() == "credit")
            .GetProperty("accountId").GetGuid());
        Assert.Equal(backing, Assert.Single(lines, p => p.GetProperty("side").GetString() == "debit")
            .GetProperty("accountId").GetGuid());
    });

    [Fact]
    public Task GuestTransferResumesAndReplaysFinalPartWithoutDuplicateTasks() => WithGuest(async g =>
    {
        var review = await g.StageFirst();
        CheckTransfer(await g.Status(review), review, "staged", "1");
        CheckTransfer(await g.Send("chunks", review.Part(0)), review, "staged", "1");
        Assert.Empty(await g.Plan.Records());

        // Lose the final response, resume from persisted status and replay the same part.
        using (var lost = await g.Http.PostAsJsonAsync("chunks", review.Part(1))) lost.EnsureSuccessStatusCode();
        CheckTransfer(await g.Status(review), review, "completed", "2");
        CheckTransfer(await g.Send("chunks", review.Part(1)), review, "completed", "2");
        var rows = await g.Plan.Records();
        Assert.Equal(review.Targets.Order(), Kind(rows, "task").Select(t => t.GetProperty("id").GetGuid()).Order());
        Assert.Equal(2, Kind(rows, "occurrence").Length);
        foreach (var command in review.Source)
        {
            var outcome = await g.Http.GetFromJsonAsync<JsonElement>(
                $"../sync/receipts/{command.OperationId}?workspaceId={g.Plan.Space}");
            Assert.Equal("accepted", outcome.GetProperty("status").GetString());
        }
    });

    [Fact]
    public Task GuestTransferCancellationDiscardsStagingAndRefusesLateFinalPart() => WithGuest(async g =>
    {
        var review = await g.StageFirst();
        var result = await g.Send("cancel", new { review.ImportId });
        Assert.Equal("cancelled", result.GetProperty("state").GetString());
        using var late = await g.Http.PostAsJsonAsync("chunks", review.Part(1));
        Assert.Contains(late.StatusCode, new[] { HttpStatusCode.Conflict, HttpStatusCode.Gone });
        Assert.Empty(await g.Plan.Records());
    });

    [Fact]
    public Task GuestTransferRejectsAnotherOwnersReadAndCancellation() => WithGuest(async g =>
    {
        var review = await g.Preview();
        var other = $"{Guid.NewGuid():N}@example.invalid";
        await Run(a => a.Request(new(other, "register"), default));
        await Run(a => a.Complete(new(other, "register", mail.Code, password), default));
        var login = await Call(a => a.Login(new(other, password, "android"), default));
        var owner = g.Http.DefaultRequestHeaders.Authorization;
        g.Http.DefaultRequestHeaders.Authorization = new("Bearer", login.AccessToken);
        using var read = await g.Http.GetAsync(review.ImportId.ToString());
        using var cancel = await g.Http.PostAsJsonAsync("cancel", new { review.ImportId });
        foreach (var response in new[] { read, cancel })
            Assert.Contains(response.StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.Forbidden });
        g.Http.DefaultRequestHeaders.Authorization = owner;
        CheckTransfer(await g.Status(review), review, "preview", "0");
    });

    [Fact]
    public Task GuestTransferRefusesUnconsentedJournal() => WithGuest(async g =>
    {
        var review = await g.Preview(blocked: true);
        using var approval = await g.Http.PostAsJsonAsync("approve", review.Approval());
        Assert.Contains(approval.StatusCode, new[]
            { HttpStatusCode.BadRequest, HttpStatusCode.Conflict, HttpStatusCode.UnprocessableEntity });
        Assert.Empty(await g.Plan.Records());
    });

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public Task GuestTransferRequiresNewReviewAfterDestinationOrPayloadChange(bool destination) =>
        WithGuest(async g =>
        {
            var review = await g.StageFirst();
            var changed = Make("CreateTask", new
                { title = "Changed", dueDate = "2027-01-03", dueTime = "12:00", timeZone = Zone });
            var part = review.Part(1);
            if (destination)
                Assert.Equal("accepted", (await g.Plan.Push(changed)).Status);
            else
                part = review.Part(1, review.Source[1] with { Payload = changed.Payload });
            using var response = await g.Http.PostAsJsonAsync("chunks", part);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var error = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("guest.review_required", error.GetProperty("code").GetString());
            var rows = Kind(await g.Plan.Records(), "task");
            if (destination)
                Assert.Equal(changed.EntityId, Assert.Single(rows).GetProperty("id").GetGuid());
            else
                Assert.Empty(rows);
        });

    [Theory]
    [InlineData("persian", "2026-12-26", "2027-01-25", "2027-02-24", true)]
    [InlineData("persian", "2027-08-22", "2027-09-22", "2028-04-19", true)]
    [InlineData(null, "2026-12-26", "2027-01-25", "2027-02-24", false)]
    [InlineData("persian", "2028-01-31", "2028-02-29", "2028-03-31", false)]
    [InlineData("gregorian", "2028-01-31", "2028-02-29", "2028-03-31", false)]
    public Task GuestTransferChecksDuePlanAgainstItsStatedCalendar(string? calendar, string first, string second,
        string third, bool valid) => WithGuest(async g =>
    {
        var space = Guid.CreateVersion7();
        var ids = Enumerable.Range(0, 3).Select(_ => Guid.CreateVersion7()).ToArray();
        var payload = new Dictionary<string, string> { ["kind"] = "rent", ["title"] = "Home", ["currency"] = "IRR",
            ["amount"] = "2500000", ["slots"] = $"{ids[0]}:{first}:open,{ids[1]}:{second}:cancelled,{ids[2]}:{third}:open" };
        if (calendar != null) payload["calendar"] = calendar;
        var plan = Make("ImportDuePlan", payload);
        var review = await g.Preview(space, [plan], ["due_plan"], ["new"]);
        await g.Send("approve", review.Approval());
        using var response = await g.Http.PostAsJsonAsync("chunks", review.Part(0));
        if (!valid)
        {
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Empty(await g.Plan.Records());
            return;
        }
        response.EnsureSuccessStatusCode();
        var rows = await g.Plan.Records();
        Assert.Equal(new[] { first, second, third }, Kind(rows, "due_slot").Select(x => x.GetProperty("value"))
            .OrderBy(x => x.GetProperty("number").GetInt32()).Select(x => x.GetProperty("dueDay").GetString()));
        Assert.Empty(Kind(rows, "entry"));
        await g.Preview(space, [plan], ["due_plan"], ["possibleDuplicate"]);
        payload.Remove("calendar");
        await g.Preview(space, [Make("ImportDuePlan", payload, plan.EntityId)], ["due_plan"], ["conflict"]);
    });

    [Fact]
    public void GuestPlanDigestsMatchTheSharedCalendarFixture()
    {
        foreach (var row in MonthlyDues().GetProperty("imports").EnumerateArray())
            Assert.Equal(row.GetProperty("digest").GetString(), GuestDigests.Item(new(Guid.CreateVersion7(),
                Guid.CreateVersion7(), "ImportDuePlan", null, row.GetProperty("payload"))));
    }

    [Theory]
    [InlineData("valid")]
    [InlineData("missing")]
    [InlineData("invalidDay")]
    [InlineData("reuse")]
    [InlineData("amount")]
    public Task GuestTransferDuePlanIsAtomicAndReplays(string scenario) => WithGuest(async g =>
    {
        var space = Guid.CreateVersion7();
        var wallet = Make("CreateAccount", new { name = "Wallet", kind = "cash", currency = "IRR",
            openingAmount = "10000000", openingDate = "2025-01-01" });
        var category = Make("CreateAccount", new { name = "Rent", kind = "expense", currency = "IRR" });
        var expense = Make("RecordExpense", new { accountId = wallet.EntityId, categoryId = category.EntityId,
            amount = "2500000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var first = Guid.CreateVersion7();
        var second = Guid.CreateVersion7();
        var third = Guid.CreateVersion7();
        var payment = scenario == "missing" ? Guid.CreateVersion7() : expense.EntityId;
        var day = scenario == "invalidDay" ? "2028-02-30" : "2028-02-29";
        var state = scenario == "reuse" ? $"paid:{payment}" : "cancelled";
        var plan = Make("ImportDuePlan", new { kind = "rent", title = "Home", currency = "IRR",
            amount = scenario == "amount" ? "2500001" : "2500000",
            slots = $"{first}:2028-01-31:paid:{payment},{second}:{day}:{state},{third}:2028-03-31:open" });
        Command[] source = [wallet, category, expense, plan];
        string[] kinds = ["ledger_account", "category", "entry", "due_plan"];
        var review = await g.Preview(space, source, kinds, ["new", "new", "new", "new"]);
        await g.Send("approve", review.Approval());
        for (var i = 0; i < 3; i++) await g.Send("chunks", review.Part(i));
        if (scenario != "valid")
        {
            using var refused = await g.Http.PostAsJsonAsync("chunks", review.Part(3));
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            CheckTransfer(await g.Status(review), review, "staged", "3");
            Assert.Empty(await g.Plan.Records());
            return;
        }
        await g.Send("chunks", review.Part(3));
        CheckTransfer(await g.Status(review), review, "completed", "4");
        CheckTransfer(await g.Send("chunks", review.Part(3)), review, "completed", "4");
        var rows = await g.Plan.Records();
        var slots = Kind(rows, "due_slot").OrderBy(x => x.GetProperty("value").GetProperty("number").GetInt32()).ToArray();
        Assert.Equal(new[] { first, second, third }, slots.Select(x => x.GetProperty("id").GetGuid()));
        Assert.Equal(payment, slots[0].GetProperty("value").GetProperty("paymentId").GetGuid());
        Assert.Equal("cancelled", slots[1].GetProperty("value").GetProperty("state").GetString());
        Assert.Single(Kind(rows, "entry"), e => e.GetProperty("value").GetProperty("kind").GetString() == "expense");
        var receipt = await g.Http.GetFromJsonAsync<JsonElement>($"../sync/receipts/{plan.OperationId}?workspaceId={g.Plan.Space}");
        Assert.Equal("1", receipt.GetProperty("entityVersion").GetString());
        Assert.Equal(new[] { first, second, third }, receipt.GetProperty("resultIds").EnumerateArray().Select(x => x.GetGuid()));
        await g.Preview(space, source, kinds, Enumerable.Repeat("possibleDuplicate", 4).ToArray());

        // A valid but omitted purchase cannot be claimed even if its ID is known.
        var extra = Make("RecordExpense", new { accountId = wallet.EntityId, categoryId = category.EntityId,
            amount = "2500000", currency = "IRR", occurredAt = When, timeZone = Zone });
        var partial = await g.Preview(space, [wallet, category, extra], ["ledger_account", "category", "entry"],
            ["possibleDuplicate", "possibleDuplicate", "new"]);
        await g.Send("approve", partial.Approval("merge", "link", "link", "create"));
        await g.Send("chunks", partial.Part(2, partNumber: 0));
        var unrelated = Make("ImportDuePlan", new { kind = "rent", title = "Other", currency = "IRR",
            amount = "2500000", slots = $"{Guid.CreateVersion7()}:2028-01-31:paid:{extra.EntityId}" });
        var missing = await g.Preview(space, [wallet, unrelated], ["ledger_account", "due_plan"],
            ["possibleDuplicate", "new"]);
        await g.Send("approve", missing.Approval("merge", "link", "create"));
        using var rejected = await g.Http.PostAsJsonAsync("chunks", missing.Part(1, partNumber: 0));
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);
        CheckTransfer(await g.Status(missing), missing, "approved", "0");
        Assert.Equal(3, Kind(await g.Plan.Records(), "due_slot").Length);
    });
}
