using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Builder;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static HttpClient QueryClient(WebApplication app, Credential key)
    {
        var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        client.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        client.DefaultRequestHeaders.Authorization = new("Bearer", key.Secret);
        return client;
    }

    private static async Task<JsonElement> Query(HttpClient client, string operationName, object variables,
        string field)
    {
        using var response = await client.PostAsJsonAsync("graphql", new { operationName, variables });
        response.EnsureSuccessStatusCode();
        Assert.True(response.Headers.CacheControl?.NoStore);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var result = Assert.Single(body.GetProperty("data").EnumerateObject());
        Assert.Equal(field, result.Name);
        return result.Value;
    }

    [Fact]
    public async Task RegisteredReadsRejectUnlistedDocumentsInvalidVariablesAndLostMembership()
    {
        var book = await BookSetup();
        await using var app = await StartHost();
        using var http = QueryClient(app, book.Key);
        var variables = new { ws = book.Space, day = "2026-12-18", zone = Zone, money = false };
        var request = new { operationName = "Today", variables };
        async Task Expect(object body, HttpStatusCode expected)
        {
            using var response = await http.PostAsJsonAsync("graphql", body);
            Assert.Equal(expected, response.StatusCode);
        }
        await Expect(new { operationName = "RecordExpense", variables }, HttpStatusCode.BadRequest);
        await Expect(new { operationName = "Today", variables, query = "mutation { createTask }" },
            HttpStatusCode.BadRequest);
        await Expect(new { operationName = "Today", variables = new { variables.ws, variables.day,
            variables.zone, variables.money, first = 999 } }, HttpStatusCode.BadRequest);
        await Expect(request with { variables = variables with { day = "2026-02-31" } }, HttpStatusCode.BadRequest);
        await Expect(request with { variables = variables with { zone = "Unknown/Zone" } }, HttpStatusCode.BadRequest);
        await Expect(new { operationName = "ReviewMoney", variables = new { variables.ws,
            from = variables.day, until = variables.day } }, HttpStatusCode.BadRequest);
        await Expect(request with { variables = variables with { ws = Guid.NewGuid() } }, HttpStatusCode.Forbidden);
        await Expect(request, HttpStatusCode.OK);
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", book.Space));
        await Sql("UPDATE access.workspace SET archived_at=now() WHERE id=$1", book.Space);
        await Sql("UPDATE access.membership SET state='ended',ended_at=now() WHERE workspace_id=$1", book.Space);
        await Expect(request, HttpStatusCode.Forbidden);
        http.DefaultRequestHeaders.Authorization = null;
        await Expect(request, HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task TodayPaginatesTiedTimesAndRequiresRestartOnRevisionChange()
    {
        var book = await BookSetup();
        var expected = new HashSet<Guid>();
        for (var i = 0; i < 21; i++)
            expected.Add((await book.Push(CreateTask())).ResultIds![1]);
        await using var app = await StartHost();
        using var http = QueryClient(app, book.Key);
        object Variables(string? after) => new { ws = book.Space, day = "2027-01-01", zone = Zone, money = false, after };
        var today = await Query(http, "Today", Variables(null), "today");
        var point = today.GetProperty("snapshot");
        Assert.Equal(book.Space, point.GetProperty("workspaceId").GetGuid());
        Assert.Equal(book.Epoch, point.GetProperty("epoch").GetGuid());
        Assert.Equal("21", point.GetProperty("revision").GetString());
        Assert.True(point.GetProperty("asOf").TryGetDateTimeOffset(out _));
        Assert.False(today.TryGetProperty("expenses", out _));
        Assert.False(today.TryGetProperty("duePayments", out _));
        var page = today.GetProperty("tasks");
        Assert.Equal(20, page.GetProperty("nodes").GetArrayLength());
        var info = page.GetProperty("pageInfo");
        Assert.True(info.GetProperty("hasNextPage").GetBoolean());
        var cursor = info.GetProperty("endCursor").GetString();
        Assert.False(string.IsNullOrEmpty(cursor));
        var last = (await Query(http, "Today", Variables(cursor), "today")).GetProperty("tasks");
        Assert.False(last.GetProperty("pageInfo").GetProperty("hasNextPage").GetBoolean());
        Assert.Single(last.GetProperty("nodes").EnumerateArray());
        foreach (var task in new[] { page, last }.SelectMany(p => p.GetProperty("nodes").EnumerateArray()))
        {
            Assert.True(expected.Remove(task.GetProperty("occurrenceId").GetGuid()));
            Assert.Equal("Call", task.GetProperty("title").GetString());
            Assert.Equal("10:30", task.GetProperty("plannedTime").GetString());
        }
        Assert.Empty(expected);
        using var malformed = await http.PostAsJsonAsync("graphql", new
            { operationName = "Today", variables = Variables("invalid") });
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        using var changedFilter = await http.PostAsJsonAsync("graphql", new { operationName = "Today",
            variables = new { ws = book.Space, day = "2027-01-02", zone = Zone, money = false, after = cursor } });
        Assert.Equal(HttpStatusCode.BadRequest, changedFilter.StatusCode);
        using var secondDevice = QueryClient(app, new("android", (await Login()).AccessToken));
        using var foreignCursor = await secondDevice.PostAsJsonAsync("graphql", new
            { operationName = "Today", variables = Variables(cursor) });
        Assert.Equal(HttpStatusCode.BadRequest, foreignCursor.StatusCode);
        Assert.Equal("22", (await book.Push(CreateTask())).Revision);
        using var stale = await http.PostAsJsonAsync("graphql", new
            { operationName = "Today", variables = Variables(cursor) });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("read.stale_cursor", (await stale.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("code").GetString());
    }

    [Fact]
    public async Task ReviewMoneyUsesEffectiveBusinessDayAndExactRialsWhilePreservingUnknownBalance()
    {
        var book = await BookSetup();
        var cash = await book.Open("cash", "9007199254741003");
        var unknown = await book.Open("bank");
        var category = await book.Open("expense");
        var purchase = Expense(cash, category);
        Assert.Equal("accepted", (await book.Push(purchase)).Status);
        const string amount = "9007199254740993";
        var correction = Make("CorrectEntry", new { effectiveEntryId = purchase.EntityId, amount,
            currency = "IRR" }, purchase.EntityId, "1");
        Assert.Equal("accepted", (await book.Push(correction)).Status);
        await using var app = await StartHost();
        using var http = QueryClient(app, book.Key);
        Task<JsonElement> Range(string from, string until) => Query(http, "ReviewMoney",
            new { ws = book.Space, from, until }, "finances");
        var before = await Range("2026-12-17", "2026-12-18");
        Assert.Equal("0", before.GetProperty("netExpense").GetString());
        var day = await Range("2026-12-18", "2026-12-19");
        Assert.Equal(amount, day.GetProperty("netExpense").GetString());
        JsonElement Account(Guid id) => Assert.Single(day.GetProperty("accounts").EnumerateArray(),
            a => a.GetProperty("id").GetGuid() == id);
        Assert.False(Account(unknown.Id).GetProperty("balanceKnown").GetBoolean());
        Assert.Equal(JsonValueKind.Null, Account(unknown.Id).GetProperty("balance").ValueKind);
        Assert.Equal("10", Account(cash.Id).GetProperty("balance").GetString());
        Assert.Equal("-" + amount, Account(cash.Id).GetProperty("netChange").GetString());
        var entry = Assert.Single(day.GetProperty("entries").GetProperty("nodes").EnumerateArray());
        Assert.Equal(purchase.EntityId, entry.GetProperty("entityId").GetGuid());
        Assert.Equal("2", entry.GetProperty("version").GetString());
        Assert.Equal(amount, entry.GetProperty("amount").GetString());
        Assert.Equal("2026-12-18", entry.GetProperty("businessDate").GetString());
        var today = await Query(http, "Today", new { ws = book.Space, day = "2026-12-18",
            zone = Zone, money = true }, "today");
        Assert.Equal(amount, today.GetProperty("expenses").GetString());
        Assert.Empty(today.GetProperty("duePayments").EnumerateArray());
        var plan = Make("ScheduleDues", new { kind = "rent", title = "Rent", first = "2026-12-18",
            count = "2", missing = "last", amount = "15001", currency = "IRR" });
        Assert.Equal("accepted", (await book.Push(plan)).Status);
        async Task<JsonElement> Today() => await Query(http, "Today", new { ws = book.Space,
            day = "2026-12-18", zone = Zone, money = true }, "today");
        var scheduled = await Today();
        var due = Assert.Single(scheduled.GetProperty("duePayments").EnumerateArray());
        Assert.Equal(plan.EntityId, due.GetProperty("installmentId").GetGuid());
        Assert.Equal("1", due.GetProperty("version").GetString());
        Assert.Equal("2026-12-18", due.GetProperty("dueOn").GetString());
        Assert.Equal("15001", due.GetProperty("outstanding").GetString());
        Assert.Equal(amount, scheduled.GetProperty("expenses").GetString());
        Assert.Equal("accepted", (await book.Push(Make("CancelDue", new {}, plan.EntityId, "1"))).Status);
        Assert.Empty((await Today()).GetProperty("duePayments").EnumerateArray());
        var effectiveEntryId = entry.GetProperty("effectiveEntryId").GetGuid();
        Assert.NotEqual(purchase.EntityId, effectiveEntryId);
        var cancel = Make("CancelEntry", new { effectiveEntryId }, purchase.EntityId, "2");
        Assert.Equal("accepted", (await book.Push(cancel)).Status);
        var cancelled = await Range("2026-12-18", "2026-12-19");
        Assert.Equal("0", cancelled.GetProperty("netExpense").GetString());
        Assert.Empty(cancelled.GetProperty("entries").GetProperty("nodes").EnumerateArray());
    }

    [Fact]
    public async Task ReviewDraftAndScheduleReturnOnlyCurrentTargetsAndDoNotApplyThem()
    {
        var s = await CaptureCoffee();
        var ws = s.Book.Space;
        await using var app = await StartHost();
        using var http = QueryClient(app, s.Book.Key);
        Task<JsonElement> Review(Guid id) => Query(http, "ReviewDraft", new { ws, id }, "draft");
        Assert.Equal(JsonValueKind.Null, (await Review(Guid.NewGuid())).ValueKind);
        var draft = await Review(s.CaptureId);
        Assert.Equal(s.CaptureId, draft.GetProperty("id").GetGuid());
        JsonElement Purchase(JsonElement view) => Assert.Single(view.GetProperty("items").EnumerateArray(),
            i => i.GetProperty("id").GetGuid() == s.ExpenseId);
        var missing = Assert.Single(Purchase(draft).GetProperty("missing").EnumerateArray());
        Assert.Equal("amount", missing.GetProperty("field").GetString());
        Assert.Equal("amount.ambiguous", missing.GetProperty("code").GetString());
        Assert.True(missing.GetProperty("allowFreeText").GetBoolean());
        Assert.Equal("accepted", (await s.Plan.Push(s.ResolveAmount())).Status);
        var corrected = Purchase(await Review(s.CaptureId));
        Assert.Equal("2", corrected.GetProperty("version").GetString());
        Assert.Empty(corrected.GetProperty("missing").EnumerateArray());
        var block = Appointment(8);
        Assert.Equal("accepted", (await s.Plan.Push(block)).Status);
        var preview = Make("ProposeMoves", new { calendarVersion = "1", moves = new[] { Move(block.EntityId, 10) } });
        var receipt = await s.Plan.Push(preview);
        Assert.Equal("accepted", receipt.Status);
        var proposal = await Query(http, "ReviewSchedule", new { ws, id = preview.EntityId }, "scheduleProposal");
        Assert.Equal(receipt.Revision, proposal.GetProperty("snapshot").GetProperty("revision").GetString());
        Assert.Equal("1", proposal.GetProperty("calendarVersion").GetString());
        var move = Assert.Single(proposal.GetProperty("moves").EnumerateArray());
        Assert.Equal(block.EntityId, move.GetProperty("targetId").GetGuid());
        Assert.Equal("1", move.GetProperty("expectedVersion").GetString());
        Assert.Equal("move", move.GetProperty("action").GetString());
        Assert.Equal(DateTimeOffset.Parse("2026-12-17T10:00:00+03:30"), move.GetProperty("startsAt").GetDateTimeOffset());
        var rows = await s.Plan.Records();
        AssertNoDraftEffects(rows);
        Assert.Equal("1", Assert.Single(Kind(rows, "block")).GetProperty("version").GetString());
    }
}
