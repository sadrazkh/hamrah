using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static Command OpenDebt(Wallet cash, string kind, string amount) => Make("OpenObligation",
        new { kind, title = "Synthetic", accountId = cash.Id, amount, occurredAt = When, timeZone = Zone, currency = "IRR" });

    private static Command PayDebt(Wallet cash, Guid id, string amount, string version, string method = "cash") =>
        Make("SettleObligation", new { accountId = cash.Id, amount, occurredAt = When, timeZone = Zone,
            currency = "IRR", method }, id, version);

    [Fact]
    public async Task ObligationReceivableClearsAndReopensWithoutIncome()
    {
        var book = await BookSetup();
        var cash = await book.Open("bank", "2000000");
        var lend = OpenDebt(cash, "receivable", "2000000");
        var id = lend.EntityId;
        var opened = await book.Push(lend);
        Assert.Equal("1", opened.EntityVersion);
        var principal = new Wallet(opened.ResultIds![1], Guid.Empty);
        var entry = opened.ResultIds[2];
        Assert.Equal(2000000m, await book.Balance(principal));
        Assert.Equal("obligation.required", (await book.Principal("collect", cash, principal, "1")).Code);
        Assert.Equal("obligation.required", (await book.Push(Make("CancelEntry",
            new { effectiveEntryId = entry }, entry, "1"))).Code);
        Assert.Equal("rejected", (await book.Push(PayDebt(cash, id, "500000", "1", "pendingCheck"))).Status);
        Assert.Equal(0m, await book.Balance(cash));
        var collect = PayDebt(cash, id, "500000", "1");
        var first = await book.Push(collect);
        Assert.Equal(first.Revision, (await book.Push(collect)).Revision);
        Assert.Equal("conflict", (await book.Push(PayDebt(cash, id, "500000", "1"))).Status);
        Assert.Equal("principal.exceeded", (await book.Push(PayDebt(cash, id, "1500001", "2"))).Code);
        Assert.Equal("obligation.has_settlements", (await book.Push(Make("ReverseObligation",
            new { entryId = entry }, id, "2"))).Code);
        var clear = await book.Push(PayDebt(cash, id, "1500000", "2", "clearedCheck"));
        Assert.Equal(0m, await book.Balance(principal));
        var undo = Make("ReverseObligation", new { entryId = clear.ResultIds![1] }, id, "3");
        Assert.Equal("4", (await book.Push(undo)).EntityVersion);
        Assert.Equal(1500000m, await book.Balance(principal));
        Assert.Equal(500000m, await book.Balance(cash));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE workspace_id=$1 AND kind IN ('expense','income')", book.Space));
        Assert.Equal("allocation.unavailable", (await book.Push(undo with { OperationId = Guid.CreateVersion7(),
            BaseVersion = "4" })).Code);
    }

    [Fact]
    public async Task ObligationFinalLineFailureRollsBackAndRepaymentReversesAllCharges()
    {
        using var sample = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "obligation-flow.json")));
        string Value(string step, string field) => sample.RootElement.GetProperty(step).GetProperty(field).GetString()!;
        var book = await BookSetup();
        var cash = await book.Open("bank", "0");
        await book.Policy(cash, "allow", 1);
        var fee = await book.Open("expense");
        var interest = await book.Open("expense");
        var open = OpenDebt(cash, Value("opening", "kind"), Value("opening", "amount"));
        var id = open.EntityId;
        var opened = await book.Push(open);
        Assert.Equal("1", opened.EntityVersion);
        var principal = new Wallet(opened.ResultIds![1], Guid.Empty);
        var payment = Make("SettleObligation", new { accountId = cash.Id, amount = Value("partial", "amount"),
            fee = Value("partial", "fee"), feeCategoryId = fee.Reference, interest = Value("partial", "interest"),
            interestCategoryId = interest.Reference, method = Value("partial", "method"), occurredAt = When,
            timeZone = Zone, currency = "IRR" }, id, "1");
        await using var lifetime = root.CreateAsyncScope();
        var sp = lifetime.ServiceProvider;
        var failure = await Assert.ThrowsAsync<PostgresException>(() =>
            sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
            {
                var (actor, member) = await sp.GetRequiredService<IAccounts>().Authorize(book.Key, book.Space, ct);
                var scope = await sp.GetRequiredService<IStream>().Open(book.Space, member, actor.DeviceId, ct);
                var db = sp.GetServices<IParticipant>().Single(p => p.Order == 16).Context.Database;
                await db.ExecuteSqlRawAsync("""
                    ALTER TABLE finance.posting ADD CONSTRAINT test_last_charge CHECK (line_no<>4) NOT VALID
                    """, ct);
                await sp.GetRequiredService<IFinance>().Apply(scope, payment, false, ct);
            }, default));
        Assert.Equal("test_last_charge", failure.ConstraintName);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE operation_id=$1", payment.OperationId));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.receipt WHERE operation_id=$1", payment.OperationId));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM finance.obligation_allocation WHERE workspace_id=$1", book.Space));
        Assert.Equal(3000000m, await book.Balance(cash));
        Assert.Equal(-3000000m, await book.Balance(principal));
        var paid = await book.Push(payment);
        Assert.Equal("2", paid.EntityVersion);
        Assert.Equal(2500m, await book.Balance(fee));
        Assert.Equal(12000m, await book.Balance(interest));
        Assert.Equal(1985500m, await book.Balance(cash));
        Assert.Equal("3", (await book.Push(PayDebt(cash, id, Value("clear", "amount"), "2", Value("clear", "method")))).EntityVersion);
        Assert.Equal(-14500m, await book.Balance(cash));
        var undo = Make("ReverseObligation", new { entryId = paid.ResultIds![1] }, id, "3");
        Assert.Equal(Value("reversePartial", "version"), (await book.Push(undo)).EntityVersion);
        Assert.Equal(0m, await book.Balance(fee));
        Assert.Equal(0m, await book.Balance(interest));
        Assert.Equal(1000000m, await book.Balance(cash));
        var rows = await new Planner(this, book.Key, book.Space, book.Epoch, "0").Records();
        var value = Assert.Single(Kind(rows, "obligation")).GetProperty("value");
        Assert.Equal(Value("reversePartial", "outstanding"), value.GetProperty("outstanding").GetString());
        Assert.Equal("open", value.GetProperty("state").GetString());
        Assert.Equal(4, Kind(rows, "obligation_allocation").Length);
    }

    [Fact]
    public async Task ObligationWarningLeavesNoPrincipalUntilExplicitApproval()
    {
        var book = await BookSetup();
        var cash = await book.Open("cash");
        var lend = OpenDebt(cash, "receivable", "1");
        var warning = (await book.Push(lend)).Warning;
        Assert.NotNull(warning);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.ledger_account WHERE workspace_id=$1 AND kind='receivable'", book.Space));
        var created = await book.Push(lend with { OperationId = Guid.CreateVersion7(), Warnings = [warning] });
        Assert.Equal("accepted", created.Status);
        Assert.Equal("2", (await book.Push(Make("ReverseObligation",
            new { entryId = created.ResultIds![2] }, lend.EntityId, "1"))).EntityVersion);
        Assert.Equal(0m, await book.Balance(cash));
    }
}
