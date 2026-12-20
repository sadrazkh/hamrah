using Xunit;
using Hamrah.Contracts;
using System.Text.Json;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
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
}
