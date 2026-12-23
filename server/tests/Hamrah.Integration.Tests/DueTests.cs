using Xunit;
using Hamrah.Contracts;
using System.Text.Json;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static JsonElement MonthlyDues() => JsonSerializer.Deserialize<JsonElement>(
        File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "monthly-dues.json")));

    [Fact]
    public async Task CheckCannotRepeatOrSettleTwice()
    {
        var b = await BookSetup();
        var cash = await b.Open("bank", "1000");
        var category = await b.Open("expense");
        Command Create(string count) => Make("ScheduleDues", new { kind = "check", title = "Test",
            first = "2028-02-29", count, missing = "last", amount = "200", currency = "IRR" });
        Assert.Equal("rejected", (await b.Push(Create("2"))).Status);
        var plan = Create("1");
        Assert.Equal("accepted", (await b.Push(plan)).Status);
        Command Pay(string amount) => Make("SettleDue", new { accountId = cash.Id,
            categoryId = category.Reference, occurredAt = When, timeZone = Zone, amount, currency = "IRR" },
            plan.EntityId, "1");
        Assert.Equal("rejected", (await b.Push(Pay("300"))).Status);
        var results = await Task.WhenAll(b.Push(Pay("200")), b.Push(Pay("200")));
        Assert.Single(results, x => x.Status == "accepted");
        Assert.Single(results, x => x.Status == "conflict");
        Assert.Equal(800m, await b.Balance(cash));
        var snapshot = JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(b.Key, b.Space, null, default)), Wire.Options);
        var rows = snapshot.GetProperty("records").EnumerateArray().ToArray();
        var paid = Assert.Single(rows, x => x.GetProperty("kind").GetString() == "due_slot").GetProperty("value");
        Assert.Equal("paid", paid.GetProperty("state").GetString());
        var entryId = paid.GetProperty("paymentId").GetGuid();
        Assert.Contains(rows, x => x.GetProperty("kind").GetString() == "entry" && x.GetProperty("id").GetGuid() == entryId);
    }

    [Theory]
    [InlineData("rent", "last", "2028-02-29")]
    [InlineData("installment", "skip", "2028-03-31")]
    public async Task ScheduleAndSettleOnce(string kind, string missing, string second)
    {
        var b = await BookSetup();
        var cash = await b.Open("bank");
        var category = await b.Open("expense");
        var plan = Make("ScheduleDues", new { kind, title = "Home", first = "2028-01-31",
            count = "3", missing, amount = "200", currency = "IRR" });
        var result = await b.Push(plan);
        Assert.Equal("accepted", result.Status);
        Assert.Equal(3, result.ResultIds!.Length);
        Assert.Equal(second, await Sql("SELECT due_day::text FROM finance.due_slot WHERE workspace_id=$1 AND id=$2",
            b.Space, result.ResultIds[1]));
        Assert.Equal(0m, await b.Balance(cash));
        var settle = Make("SettleDue", new { accountId = cash.Id, categoryId = category.Reference,
            occurredAt = When, timeZone = Zone, amount = "200", currency = "IRR" }, plan.EntityId, "1");
        var warning = await b.Push(settle);
        Assert.Equal("needsConfirmation", warning.Status);
        Assert.Equal(0m, await b.Balance(cash));
        var reviewed = settle with { OperationId = Guid.CreateVersion7(), Warnings = [warning.Warning!] };
        var accepted = await b.Push(reviewed);
        Assert.Equal("accepted", accepted.Status);
        Assert.Equal("2", accepted.EntityVersion);
        await b.Push(reviewed);
        Assert.NotEqual("accepted", (await b.Push(settle with { OperationId = Guid.CreateVersion7() })).Status);
        Assert.Equal(-200m, await b.Balance(cash));
        var cancel = Make("CancelDue", new { }, result.ResultIds[1], "1");
        Assert.Equal("accepted", (await b.Push(cancel)).Status);
        Assert.NotEqual("accepted", (await b.Push(settle with { OperationId = Guid.CreateVersion7(), EntityId = cancel.EntityId })).Status);
    }

    [Fact]
    public async Task ScheduledDatesMatchTheSharedCalendarFixture()
    {
        var b = await BookSetup();
        var fixture = MonthlyDues();
        async Task<(string Status, string[] Days)> Schedule(string first, string missing, string? calendar, int count)
        {
            var payload = new Dictionary<string, string> { ["kind"] = "rent", ["title"] = "Home", ["first"] = first,
                ["count"] = count.ToString(), ["missing"] = missing, ["amount"] = "200", ["currency"] = "IRR" };
            if (calendar != null) payload["calendar"] = calendar;
            var result = await b.Push(Make("ScheduleDues", payload));
            if (result.Status != "accepted") return (result.Status, []);
            var days = (string)(await Sql("""
                SELECT string_agg(due_day::text, ',' ORDER BY number) FROM finance.due_slot
                WHERE workspace_id=$1 AND plan_id=$2
                """, b.Space, result.ResultIds![0]))!;
            return (result.Status, days.Split(','));
        }
        static string? Calendar(JsonElement row) => row.TryGetProperty("calendar", out var value) ? value.GetString() : null;

        foreach (var row in fixture.GetProperty("cases").EnumerateArray())
        {
            var days = row.GetProperty("days").Deserialize<string[]>()!;
            var result = await Schedule(days[0], row.GetProperty("missing").GetString()!, Calendar(row), days.Length);
            Assert.Equal(days, result.Days);
        }
        var saved = await Sql("SELECT count(*) FROM finance.due_slot WHERE workspace_id=$1", b.Space);
        foreach (var row in fixture.GetProperty("rejected").EnumerateArray())
            Assert.Equal("rejected", (await Schedule(row.GetProperty("first").GetString()!,
                row.GetProperty("missing").GetString()!, Calendar(row), row.GetProperty("count").GetInt32())).Status);
        Assert.Equal(saved, await Sql("SELECT count(*) FROM finance.due_slot WHERE workspace_id=$1", b.Space));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE workspace_id=$1", b.Space));

        // Ten years at a time. Every twelfth date must be the published new year.
        var nowruz = fixture.GetProperty("nowruz").Deserialize<string[]>()!;
        for (var i = 0; i < nowruz.Length - 1; i += 9)
        {
            var years = nowruz.Skip(i).Take(10).ToArray();
            var result = await Schedule(years[0], "last", "persian", (years.Length - 1) * 12 + 1);
            Assert.Equal(years, result.Days.Where((_, n) => n % 12 == 0));
        }
    }

    [Fact]
    public async Task DueDeferralsPreserveOriginalAnchorAndAllowPaymentAtCurrentVersion()
    {
        var b = await BookSetup();
        var cash = await b.Open("bank", "1000");
        var category = await b.Open("expense");
        var plan = Make("ScheduleDues", new { kind = "rent", title = "Home", first = "2028-01-31",
            count = "3", missing = "skip", amount = "200", currency = "IRR" });
        var ids = (await b.Push(plan)).ResultIds!;
        Command Defer(string dueDay, string version) => Make("DeferDue", new { dueDay }, ids[1], version);
        foreach (var day in new[] { "2028-03-31", "2028-02-29", "2028-04-31", "2201-01-01" })
            Assert.Equal("rejected", (await b.Push(Defer(day, "1"))).Status);
        var first = Defer("2028-04-02", "1");
        Assert.Equal("2", (await b.Push(first)).EntityVersion);
        Assert.Equal("2", (await b.Push(first)).EntityVersion);
        Assert.Equal("conflict", (await b.Push(Defer("2028-05-01", "1"))).Status);
        Assert.Equal("3", (await b.Push(Defer("2028-05-31", "2"))).EntityVersion);
        var pay = Make("SettleDue", new { accountId = cash.Id, categoryId = category.Reference,
            occurredAt = When, timeZone = Zone, amount = "200", currency = "IRR" }, ids[1], "3");
        Assert.Equal("4", (await b.Push(pay)).EntityVersion);
        Assert.Equal("conflict", (await b.Push(Defer("2028-06-01", "4"))).Status);
        Assert.Equal(800m, await b.Balance(cash));

        var snapshot = JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(b.Key, b.Space, null, default)), Wire.Options);
        JsonElement Slot(int index) => snapshot.GetProperty("records").EnumerateArray()
            .Single(x => x.GetProperty("id").GetGuid() == ids[index]).GetProperty("value");
        Assert.Equal("2028-01-31", Slot(0).GetProperty("dueDay").GetString());
        Assert.Equal("2028-03-31", Slot(1).GetProperty("originalDay").GetString());
        Assert.Equal("2028-05-31", Slot(1).GetProperty("dueDay").GetString());
        Assert.Equal("paid", Slot(1).GetProperty("state").GetString());
        Assert.Equal("2028-05-31", Slot(2).GetProperty("dueDay").GetString());
    }

    [Fact]
    public async Task DueCancellationRechecksEntireOpenSuffixAfterCompetingPayment()
    {
        var b = await BookSetup();
        var cash = await b.Open("bank", "1000");
        var category = await b.Open("expense");
        var plan = Make("ScheduleDues", new { kind = "installment", title = "Home", first = "2028-01-31",
            count = "5", missing = "last", amount = "200", currency = "IRR" });
        var ids = (await b.Push(plan)).ResultIds!;
        Assert.Equal("accepted", (await b.Push(Make("CancelDue", new {}, ids[3], "1"))).Status);
        Command Cancel(string reviewed, string scope = "future") =>
            Make("CancelFutureDues", new { scope, reviewed }, ids[1], "1");
        Assert.Equal("rejected", (await b.Push(Cancel("2:1,3:1,5:1", "all"))).Status);
        Assert.Equal("accepted", (await b.Push(Make("DeferDue", new { dueDay = "2028-07-01" }, ids[4], "1"))).Status);
        Assert.Equal("conflict", (await b.Push(Cancel("2:1,3:1,5:1"))).Status);
        var stale = Cancel("2:1,3:1,5:2");
        var pay = Make("SettleDue", new { accountId = cash.Id, categoryId = category.Reference,
            occurredAt = When, timeZone = Zone, amount = "200", currency = "IRR" }, ids[2], "1");
        var payment = await b.Push(pay);
        Assert.Equal("accepted", payment.Status);
        Assert.Equal("conflict", (await b.Push(stale)).Status);
        Assert.Equal("conflict", (await b.Push(Cancel("2:1"))).Status);
        var confirmed = Cancel("2:1,5:2");
        var receipt = await b.Push(confirmed);
        Assert.Equal("2", receipt.EntityVersion);
        Assert.Equal(new[] { ids[1], ids[4] }, receipt.ResultIds);
        Assert.Equal(receipt.ResultIds, (await b.Push(confirmed)).ResultIds);
        Assert.Equal("1,2,2,2,3", await Sql("""
            SELECT string_agg(version::text, ',' ORDER BY number) FROM finance.due_slot
            WHERE workspace_id=$1 AND plan_id=$2
            """, b.Space, ids[0]));
        Assert.Equal(payment.ResultIds![1], await Sql(
            "SELECT payment_id FROM finance.due_slot WHERE workspace_id=$1 AND id=$2", b.Space, ids[2]));
        Assert.Equal(800m, await b.Balance(cash));
    }
}
