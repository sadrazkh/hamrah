using System.Text.Json;
using Hamrah.Contracts;
using Npgsql;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using System.Net.Http.Json;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed record Wallet(Guid Id, Guid Reference);
    private sealed class Book(DatabaseTests tests, Credential key, Guid workspace, Guid epoch)
    {
        public Guid Space => workspace;
        public Credential Key => key;
        public Guid Epoch => epoch;
        public Task<Outcome> Push(Command cmd) =>
            tests.Stream(r => r.Push(key, workspace, epoch, cmd, default));

        public async Task<Wallet> Open(string kind, string? opening = null)
        {
            var cmd = Make("CreateAccount", new { name = kind, kind, currency = "IRR", openingAmount = opening,
                openingDate = opening == null ? null : "2025-01-01" });
            var outcome = await Push(cmd);
            Assert.Equal("accepted", outcome.Status);
            return new(cmd.EntityId, outcome.ResultIds![^1]);
        }

        public async Task<decimal> Balance(Wallet wallet) => (decimal)(await tests.Sql("""
            SELECT coalesce(sum(CASE WHEN side='debit' THEN amount_irr ELSE -amount_irr END),0)
            FROM finance.posting WHERE workspace_id=$1 AND account_id=$2
            """, workspace, wallet.Id))!;

        public Task<Outcome> Principal(string action, Wallet cash, Wallet principal, string amount) =>
            Push(Make("RecordPrincipal", new { accountId = cash.Id, principalAccountId = principal.Id,
                action, amount, currency = "IRR", occurredAt = When, timeZone = Zone }));

        public Task<Outcome> Policy(Wallet cash, string mode, int version) =>
            Push(Make("SetBalancePolicy", new { unknownPolicy = mode, negativePolicy = mode },
                cash.Reference, version.ToString()));
    }

    private const string When = "2026-12-17T22:00:00Z";
    private const string Zone = "Asia/Tehran";
    private static Command Make(string type, object payload, Guid? id = null, string? version = null) =>
        new(Guid.CreateVersion7(), id ?? Guid.NewGuid(), type, version,
            JsonSerializer.SerializeToElement(payload, Wire.Options));

    private static Command Expense(Wallet cash, Wallet category, string amount = "2500000") =>
        Make("RecordExpense", new { accountId = cash.Id, categoryId = category.Reference,
            amount, currency = "IRR", occurredAt = When, timeZone = Zone });

    private static Command Transfer(Wallet from, Wallet to, Wallet? feeCategory = null, string? fee = null,
        string amount = "30000000") => Make("Transfer", new { fromAccountId = from.Id, toAccountId = to.Id,
            amount, currency = "IRR", occurredAt = When, timeZone = Zone, fee, feeCategoryId = feeCategory?.Reference });

    private async Task<Book> BookSetup()
    {
        var (key, space, epoch, _) = await StartStream();
        return new(this, key, space, epoch);
    }

    // The runtime role cannot alter tables, so the owner adds and removes the test-only constraint.
    private async Task<IAsyncDisposable> PostingFault(string name, int line)
    {
        var fault = new Fault(() => Sql($"ALTER TABLE finance.posting DROP CONSTRAINT IF EXISTS {name}"));
        await fault.DisposeAsync();
        await Sql($"ALTER TABLE finance.posting ADD CONSTRAINT {name} CHECK (line_no<>{line}) NOT VALID");
        return fault;
    }

    private sealed class Fault(Func<Task> remove) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => new(remove());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LedgerFailureOnFeeOrAfterPostingLeavesNoEffects(bool failFee)
    {
        var book = await BookSetup();
        var from = await book.Open("bank", "100000000");
        var to = await book.Open("bank", "0");
        var cost = await book.Open("expense");
        var cmd = Transfer(from, to, cost, "20000");
        await using var lifetime = root.CreateAsyncScope();
        var sp = lifetime.ServiceProvider;
        async Task Fail() => await sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
        {
            var (actor, member) = await sp.GetRequiredService<IAccounts>().Authorize(book.Key, book.Space, ct);
            var scope = await sp.GetRequiredService<IStream>().Open(book.Space, member, actor.DeviceId, ct);
            var effect = await sp.GetRequiredService<IFinance>().Apply(scope, cmd, false, ct);
            Assert.Equal(4, effect.Changes.Length);
            throw new InvalidOperationException("Induced failure before receipt");
        }, default);
        if (failFee)
        {
            await using var fault = await PostingFault("test_fee_failure", 3);
            var failure = await Assert.ThrowsAsync<PostgresException>(Fail);
            Assert.Equal("test_fee_failure", failure.ConstraintName);
        }
        else await Assert.ThrowsAsync<InvalidOperationException>(Fail);
        Assert.Equal(100000000m, await book.Balance(from));
        Assert.Equal(0m, await book.Balance(to));
        Assert.Equal(0m, await book.Balance(cost));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE operation_id=$1", cmd.OperationId));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.receipt WHERE operation_id=$1", cmd.OperationId));
        Assert.Equal("4", (await book.Push(cmd)).Revision);
    }

    [Fact]
    public async Task LedgerHttpSnapshotApprovalAndReplicaAreConsistent()
    {
        var book = await BookSetup();
        var cash = await book.Open("bank");
        var category = await book.Open("expense");
        await using var app = await StartHost();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        http.DefaultRequestHeaders.Authorization = new("Bearer", book.Key.Secret);
        var capabilities = await http.GetFromJsonAsync<JsonElement>("capabilities");
        Assert.Contains("RecordExpense", capabilities.GetProperty("supportedCommands")
            .EnumerateArray().Select(c => c.GetString()));
        var snapshot = await http.GetFromJsonAsync<JsonElement>($"sync/snapshot?workspaceId={book.Space}");
        Assert.Equal(4, snapshot.GetProperty("records").GetArrayLength());
        var cursor = snapshot.GetProperty("finalCursor").GetString();
        async Task<JsonElement> Send(Command cmd)
        {
            var response = await http.PostAsJsonAsync("sync/push", new Push(1, book.Space, book.Epoch, [cmd]));
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("results")[0];
        }
        var buy = Expense(cash, category, "12345");
        var warning = (await Send(buy)).GetProperty("warning").Deserialize<BalanceWarning>(Wire.Options)!;
        var confirm = buy with { OperationId = Guid.CreateVersion7(), Warnings = [warning] };
        Assert.Equal("accepted", (await Send(confirm)).GetProperty("status").GetString());
        var page = await http.GetFromJsonAsync<JsonElement>($"sync/changes?workspaceId={book.Space}&cursor={cursor}");
        var changes = Assert.Single(page.GetProperty("batches").EnumerateArray()).GetProperty("changes");
        Assert.Equal(3, changes.GetArrayLength());
        Assert.Equal("12345", changes[1].GetProperty("value").GetProperty("amount").GetString());
        var after = await http.GetFromJsonAsync<JsonElement>($"sync/snapshot?workspaceId={book.Space}");
        Assert.Equal(7, after.GetProperty("records").GetArrayLength());
        var opening = Make("SetBalancePolicy", new { openingAmount = "15000", openingDate = "2026-01-01",
            unknownPolicy = "warn", negativePolicy = "block" }, cash.Reference, "1");
        Assert.Equal("accepted", (await book.Push(opening)).Status);
        Assert.Equal(2655m, await book.Balance(cash));
        Assert.Equal("balance.negative.blocked", (await book.Push(Expense(cash, category, "2656"))).Code);
    }

    [Fact]
    public async Task LedgerReplaysReferenceCasesWithoutMixingPrincipalFeeOrIncome()
    {
        var book = await BookSetup();
        var mellat = await book.Open("bank", "100000000");
        var blu = await book.Open("bank", "20000000");
        var cafe = await book.Open("expense");
        var ali = await book.Open("receivable");
        var sara = await book.Open("payable");
        var salary = await book.Open("income");
        Assert.Equal("accepted", (await book.Push(Expense(mellat, cafe))).Status);
        Assert.Equal("accepted", (await book.Push(Transfer(mellat, blu))).Status);
        Assert.Equal("accepted", (await book.Principal("lend", mellat, ali, "20000000")).Status);
        Assert.Equal("accepted", (await book.Principal("collect", mellat, ali, "5000000")).Status);
        Assert.Equal(52500000m, await book.Balance(mellat));
        Assert.Equal(50000000m, await book.Balance(blu));
        Assert.Equal(15000000m, await book.Balance(ali));
        Assert.Equal(2500000m, await book.Balance(cafe));
        Assert.Equal("principal.exceeded", (await book.Principal("collect", mellat, ali, "15000001")).Code);
        await book.Principal("borrow", blu, sara, "10000000");
        Assert.Equal(-10000000m, await book.Balance(sara));
        await book.Principal("repay", blu, sara, "10000000");
        Assert.Equal(0m, await book.Balance(sara));
        Assert.Equal(0m, await book.Balance(salary));
        Assert.Equal("rejected", (await book.Push(Transfer(blu, blu))).Status);
        Assert.Equal("rejected", (await book.Push(Transfer(mellat, blu, cafe, "1", long.MaxValue.ToString()))).Status);
        Assert.Equal("accepted", (await book.Push(Transfer(mellat, blu, cafe, "20000"))).Status);
        Assert.Equal(22480000m, await book.Balance(mellat));
        Assert.Equal(80000000m, await book.Balance(blu));
        Assert.Equal(2520000m, await book.Balance(cafe));
        await book.Push(Make("RecordIncome", new { accountId = mellat.Id, categoryId = salary.Reference,
            amount = "80000000", currency = "IRR", occurredAt = When, timeZone = Zone }));
        Assert.Equal(-80000000m, await book.Balance(salary));
        Assert.Equal(102480000m, await book.Balance(mellat));
    }

    [Theory]
    [InlineData(null, "balance.unknown")]
    [InlineData("0", "balance.negative")]
    public async Task LedgerRequiresFreshApprovalAndHonorsPolicies(string? opening, string code)
    {
        var book = await BookSetup();
        var cash = await book.Open("cash", opening);
        var food = await book.Open("expense");
        var cmd = Expense(cash, food);
        var first = await book.Push(cmd);
        Assert.Equal("needsConfirmation", first.Status);
        Assert.Equal(code, first.Warning!.Code);
        Assert.Null(first.Revision);
        Assert.Equal(0m, await book.Balance(cash));
        var approved = cmd with { Warnings = [first.Warning] };
        Assert.Equal("operation.reused", (await book.Push(approved)).Code);
        var changed = Expense(cash, food, "4000000") with { EntityId = cmd.EntityId, Warnings = [first.Warning] };
        Assert.Equal("needsConfirmation", (await book.Push(changed)).Status);
        Assert.Equal(0m, await book.Balance(cash));
        await book.Open("income");
        var stale = await book.Push(approved with { OperationId = Guid.NewGuid() });
        Assert.Equal("needsConfirmation", stale.Status);
        Assert.NotEqual(first.Warning.ObservedRevision, stale.Warning!.ObservedRevision);
        var confirmed = approved with { OperationId = Guid.NewGuid(), Warnings = [stale.Warning] };
        Assert.Equal("accepted", (await book.Push(confirmed)).Status);
        Assert.Equal("accepted", (await book.Push(confirmed)).Status);
        Assert.Equal(-2500000m, await book.Balance(cash));
        Assert.Equal("2", (await book.Policy(cash, "block", 1)).EntityVersion);
        Assert.Equal(code + ".blocked", (await book.Push(Expense(cash, food))).Code);
        Assert.Equal("conflict", (await book.Policy(cash, "allow", 1)).Status);
        Assert.Equal("3", (await book.Policy(cash, "allow", 2)).EntityVersion);
        Assert.Equal("accepted", (await book.Push(Expense(cash, food))).Status);
        Assert.Equal(-5000000m, await book.Balance(cash));
    }

    [Fact]
    public async Task LedgerConcurrentCorrectionsUseCurrentBalanceButPreservePurchaseDay()
    {
        var book = await BookSetup();
        var cash = await book.Open("cash", "2500000");
        var food = await book.Open("expense");
        var income = await book.Open("income");
        await book.Policy(cash, "block", 1);
        var expense = Expense(cash, food);
        await book.Push(expense);
        await book.Push(Make("RecordIncome", new { accountId = cash.Id, categoryId = income.Reference,
            amount = "350000", currency = "IRR", occurredAt = "2026-12-20T13:00:00Z", timeZone = Zone }));
        var correct = Make("CorrectEntry", new { effectiveEntryId = expense.EntityId, amount = "2800000",
            currency = "IRR" }, expense.EntityId, "1");
        var competing = correct with { OperationId = Guid.NewGuid() };
        var results = await Task.WhenAll(book.Push(correct), book.Push(competing));
        var winner = Assert.Single(results, x => x.Status == "accepted");
        Assert.Single(results, x => x.Status == "conflict");
        Assert.Equal("2", winner.EntityVersion);
        Assert.Equal(winner.Revision, (await book.Push(winner.OperationId == correct.OperationId ? correct : competing)).Revision);
        Assert.Equal(50000m, await book.Balance(cash));
        Assert.Equal(2800000m, await book.Balance(food));
        Assert.Equal(2L, await Sql("""
            SELECT count(*) FROM finance.entry WHERE workspace_id=$1 AND operation_id=$2
            AND business_date='2026-12-18' AND occurred_at='2026-12-17T22:00:00Z' AND created_at<>occurred_at
            """, book.Space, winner.OperationId));
        var latest = (Guid)(await Sql("SELECT id FROM finance.entry WHERE workspace_id=$1 AND replaces_id=$2",
            book.Space, expense.EntityId))!;
        var cancel = Make("CancelEntry", new { effectiveEntryId = latest }, expense.EntityId, "2");
        Assert.Equal("accepted", (await book.Push(cancel)).Status);
        Assert.Equal(0m, await book.Balance(food));
        Assert.Equal("entry.cancelled", (await book.Push(correct with { OperationId = Guid.NewGuid() })).Code);
    }
}
