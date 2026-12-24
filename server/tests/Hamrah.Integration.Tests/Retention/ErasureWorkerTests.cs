using Hamrah.Access;
using Hamrah.Assistant;
using Hamrah.Contracts;
using Hamrah.Finance;
using Hamrah.Host;
using Hamrah.Persistence;
using Hamrah.Planning;
using Hamrah.Sync;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    // Freeze on a PostgreSQL-representable instant. Never alter the real system clock.
    private sealed class ErasureClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.FromUnixTimeMilliseconds(
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private ServiceProvider ErasureFixture(ErasureClock clock)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<TimeProvider>(clock);
        services.AddDatabase(dsn);
        services.AddAccess();
        services.AddSingleton<IClosureJournal>(journal);
        services.AddSingleton<IVerificationMail>(mail);
        services.AddSync();
        services.AddPlanning();
        services.AddAssistant();
        services.AddFinance();
        services.AddScoped<Replication>();
        services.AddScoped<CreateWorkspace>();
        return services.BuildServiceProvider(validateScopes: true);
    }

    private static async Task SuspendForErasure(ServiceProvider services, Credential key, string secret, string code)
    {
        await using var lifetime = services.CreateAsyncScope();
        await lifetime.ServiceProvider.GetRequiredService<IAccountSuspension>()
            .Suspend(key, new(secret, true, code), default);
    }

    private async Task CancelErasure(ServiceProvider services, string code)
    {
        await using var lifetime = services.CreateAsyncScope();
        await lifetime.ServiceProvider.GetRequiredService<IAccountSuspension>()
            .Cancel(new(password, code, Email: address), default);
    }

    // Sql always opens an independent connection. Check committed content, not tracked entity state.
    private async Task CheckErasureImage(Guid owner, Guid space, bool retained)
    {
        var checks = new[]
        {
            "access.workspace", "access.membership", "sync.sync_head", "sync.receipt",
            "assistant.capture", "assistant.draft_item", "planning.note", "planning.task",
            "planning.goal", "finance.saving_goal", "finance.saving_allocation",
            "finance.obligation", "finance.obligation_allocation", "finance.entry",
            "finance.posting", "finance.due_slot", "finance.ledger_account"
        };
        foreach (var table in checks)
        {
            var key = table == "access.workspace" ? "id" : "workspace_id";
            var found = (bool)(await Sql($"SELECT EXISTS (SELECT 1 FROM {table} WHERE {key}=$1)", space))!;
            Assert.True(retained == found, $"Unexpected erasure image in {table}.");
        }
        Assert.Equal(retained, await Sql("SELECT EXISTS (SELECT 1 FROM access.app_user WHERE id=$1)", owner));
        Assert.Equal(retained, await Sql("SELECT EXISTS (SELECT 1 FROM access.auth_session WHERE user_id=$1)", owner));
        Assert.Equal(retained, await Sql("SELECT EXISTS (SELECT 1 FROM access.telegram_voice WHERE user_id=$1)", owner));
    }

    private async Task SeedErasureImage(Book book)
    {
        var cash = await book.Open("bank", "1000000");
        var target = await book.Open("cash", "0");
        var transfer = Transfer(cash, target, amount: "300000");
        Assert.Equal("accepted", (await book.Push(transfer)).Status);
        var credit = (Guid)(await Sql(
            "SELECT id FROM finance.posting WHERE workspace_id=$1 AND entry_id=$2 AND account_id=$3",
            book.Space, transfer.EntityId, target.Id))!;
        var goal = Make("CreateGoal", new { title = "Synthetic", source = "finance", unit = "IRR", target = "1000000" });
        Assert.Equal("accepted", (await book.Push(goal)).Status);
        Assert.Equal("accepted", (await book.Push(Make("BindSavingGoal",
            new { accountId = target.Id, goalVersion = "1" }, goal.EntityId))).Status);
        Assert.Equal("accepted", (await book.Push(Make("AllocateSaving",
            new { postingId = credit, amount = "100" }, goal.EntityId, "1"))).Status);
        var loan = OpenDebt(cash, "receivable", "1000");
        Assert.Equal("accepted", (await book.Push(loan)).Status);
        Assert.Equal("accepted", (await book.Push(PayDebt(cash, loan.EntityId, "500", "1"))).Status);
        var category = await book.Open("expense");
        var rent = Make("ScheduleDues", new { kind = "rent", title = "Synthetic", first = "2028-01-31",
            count = "2", missing = "last", amount = "200", currency = "IRR" });
        Assert.Equal("accepted", (await book.Push(rent)).Status);
        Assert.Equal("accepted", (await book.Push(Make("SettleDue", new { accountId = cash.Id,
            categoryId = category.Reference, occurredAt = When, timeZone = Zone, amount = "200", currency = "IRR" },
            rent.EntityId, "1"))).Status);
        Assert.Equal("accepted", (await book.Push(CreateTask())).Status);
        Assert.Equal("accepted", (await book.Push(PrivateEntry())).Status);
        Assert.Equal("accepted", (await book.Push(Make("CaptureText", new
        {
            text = "Spent 250 on coffee. Call Sara tomorrow at 9 am.", locale = "en",
            capturedAt = CaptureInstant, timeZone = Zone, allowExternalProcessing = false
        }))).Status);
    }

    [Fact]
    public async Task ErasureWorkerQuarantinesHistoricalSharedOwnershipBeforePreparing()
    {
        var book = await BookSetup();
        var principal = (await Call(a => a.Check(book.Key, default))).UserId;
        var other = await User();
        var clock = new ErasureClock();
        await using var fixture = ErasureFixture(clock);
        var worker = new ErasureWorker(fixture.GetRequiredService<IServiceScopeFactory>());
        await SuspendForErasure(fixture, book.Key, password, UndoCode());
        var closed = journal.Latest(principal)!;
        await Sql("""
            INSERT INTO access.membership(workspace_id,id,user_id,role,state,joined_at,ended_at,created_at)
            VALUES ($1,$2,$3,'owner','ended',now(),now(),now())
            """, book.Space, Guid.NewGuid(), other);
        clock.Now = clock.Now.AddDays(31);
        var fault = await Assert.ThrowsAsync<ApiFault>(() =>
            worker.RunOne(principal, closed.CycleId!.Value, default));
        Assert.Equal("closure.quarantine", fault.Message);
        Assert.Equal(closed, journal.Latest(principal));
        Assert.Equal(2L, await Sql("SELECT count(*) FROM access.membership WHERE workspace_id=$1", book.Space));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.closure_work WHERE principal_id=$1", principal));
    }

    [Fact]
    public async Task ErasureWorkerSweepSkipsAmbiguousFirstOwnerWithoutStarvingNext()
    {
        var book = await BookSetup();
        var first = (await Call(a => a.Check(book.Key, default))).UserId;
        var name = Guid.NewGuid().ToString("N");
        await Run(a => a.Register(new(name, password), default));
        var second = await Call(a => a.Login(new(null, password, "android", name), default));
        var eligible = second.Actor.UserId;
        var blockedSpace = book.Space;
        if (first.CompareTo(eligible) > 0)
        {
            (first, eligible) = (eligible, first);
            blockedSpace = Assert.Single(second.Actor.WorkspaceIds);
        }
        var clock = new ErasureClock();
        await using var fixture = ErasureFixture(clock);
        var worker = new ErasureWorker(fixture.GetRequiredService<IServiceScopeFactory>());
        await SuspendForErasure(fixture, book.Key, password, UndoCode());
        await SuspendForErasure(fixture, new("android", second.AccessToken), password, UndoCode());
        var closed = journal.Latest(first)!;
        await Sql("""
            INSERT INTO access.membership(workspace_id,id,user_id,role,state,joined_at,ended_at,created_at)
            VALUES ($1,$2,$3,'owner','ended',now(),now(),now())
            """, blockedSpace, Guid.NewGuid(), await User());
        clock.Now = clock.Now.AddDays(31);
        // An inconsistent checkpoint is not an ownership issue. The entire sweep must stop.
        var evidence = journal.Evidence;
        journal.Replace("");
        var failure = await Assert.ThrowsAsync<ApiFault>(() => worker.Sweep(1, default));
        Assert.Equal("closure.quarantine", failure.Code);
        Assert.Equal("closing", await Sql("SELECT state FROM access.app_user WHERE id=$1", eligible));
        journal.Replace(evidence);
        Assert.Equal(1, await worker.Sweep(1, default));
        Assert.Equal("purge", journal.Latest(eligible)!.Event);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.app_user WHERE id=$1", eligible));
        Assert.Equal(0, await worker.Sweep(1, default));
        Assert.Equal(closed, journal.Latest(first));
        Assert.Equal("closing", await Sql("SELECT state FROM access.app_user WHERE id=$1", first));
        Assert.Equal(2L, await Sql("SELECT count(*) FROM access.membership WHERE workspace_id=$1", blockedSpace));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.closure_work WHERE principal_id=$1", first));
    }

    [Fact]
    public async Task ErasureWorkerRollsBackPartialWritesAndVerifiesOwnerOnlyAfterRetry()
    {
        var book = await BookSetup();
        var id = (await Call(a => a.Check(book.Key, default))).UserId;
        await SeedErasureImage(book);
        var otherName = Guid.NewGuid().ToString("N");
        await Run(a => a.Register(new(otherName, password), default));
        var other = await Call(a => a.Login(new(null, password, "android", otherName), default));
        var space = Assert.Single(other.Actor.WorkspaceIds);
        var epoch = (Guid)(await Sql("SELECT epoch FROM sync.sync_head WHERE workspace_id=$1", space))!;
        var otherBook = new Book(this, new("android", other.AccessToken), space, epoch);
        var wallet = await otherBook.Open("bank", "1234");

        var clock = new ErasureClock();
        await using var fixture = ErasureFixture(clock);
        Assert.Null(fixture.GetService<ErasureWorker>());
        var worker = new ErasureWorker(fixture.GetRequiredService<IServiceScopeFactory>());
        var proof = UndoCode();
        await SuspendForErasure(fixture, book.Key, password, proof);
        // Suspension already removes this row. A restored image can bring one back.
        await Sql("INSERT INTO access.telegram_voice(user_id,day,used) VALUES ($1,current_date,3)", id);
        var cycle = journal.Latest(id)!.CycleId!.Value;
        var deadline = clock.Now.AddDays(30);
        clock.Now = deadline.AddTicks(-10);
        Assert.False(await worker.RunOne(id, cycle, default));
        clock.Now = deadline;
        Assert.False(await worker.RunOne(id, Guid.NewGuid(), default));
        await CheckErasureImage(id, book.Space, true);
        // Even a due owner has no permission outside the locked purge transaction.
        var denied = await Assert.ThrowsAsync<PostgresException>(() =>
            Sql("SELECT finance.erase_workspace($1,$2,$3)", id, cycle, book.Space));
        Assert.Equal("42501", denied.SqlState);
        var immutable = await Assert.ThrowsAsync<PostgresException>(() =>
            Sql("DELETE FROM finance.posting WHERE workspace_id=$1", book.Space));
        Assert.Equal("23514", immutable.SqlState);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.erasure_scope"));

        // A temporary test-only fault on the final owner deletion rolls back all preceding module deletes.
        var trigger = "fail_erase_" + id.ToString("N");
        await Sql($"""
            CREATE FUNCTION access.{trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'fixture failure' USING ERRCODE='P0001'; END $$;
            CREATE TRIGGER {trigger} BEFORE DELETE ON access.app_user FOR EACH ROW
                WHEN (OLD.id='{id}'::uuid) EXECUTE FUNCTION access.{trigger}();
            """);
        try
        {
            var error = await Record.ExceptionAsync(() => worker.RunOne(id, cycle, default));
            Assert.Equal("P0001", Assert.IsType<PostgresException>(error?.GetBaseException()).SqlState);
        }
        finally
        {
            await Sql($"DROP TRIGGER {trigger} ON access.app_user; DROP FUNCTION access.{trigger}();");
        }
        await CheckErasureImage(id, book.Space, true);
        var pending = journal.Latest(id)!;
        Assert.Equal("prepare.purge", pending.Event);
        journal.InterruptCommit = true;
        await Assert.ThrowsAsync<IOException>(() => worker.RunOne(id, cycle, default));
        await CheckErasureImage(id, book.Space, false);
        Assert.Equal(pending, journal.Latest(id));
        journal.InterruptCommit = false;
        journal.Restart();
        Assert.Equal(1, await worker.Sweep(100, default));
        var completed = journal.Latest(id)!;
        Assert.Equal("purge", completed.Event);
        Assert.Equal(pending.OperationId, completed.OperationId);
        Assert.True(await worker.RunOne(id, cycle, default));
        Assert.Equal(0, await worker.Sweep(100, default));
        Assert.Equal(completed, journal.Latest(id));
        Assert.DoesNotContain(proof, journal.Evidence);
        Assert.DoesNotContain("SyntheticPrivateBody", journal.Evidence);
        Assert.DoesNotContain(address, journal.Evidence);
        await CheckErasureImage(id, book.Space, false);
        Assert.Equal(1234m, await otherBook.Balance(wallet));
        await Check(other);
    }

    [Theory]
    [InlineData(-10)]
    [InlineData(0)]
    public async Task ErasureWorkerAndCancellationSerializeAtExactDeadline(int ticks)
    {
        var book = await BookSetup();
        var id = (await Call(a => a.Check(book.Key, default))).UserId;
        var clock = new ErasureClock();
        await using var fixture = ErasureFixture(clock);
        var worker = new ErasureWorker(fixture.GetRequiredService<IServiceScopeFactory>());
        var proof = UndoCode();
        await SuspendForErasure(fixture, book.Key, password, proof);
        var cycle = journal.Latest(id)!.CycleId!.Value;
        var deadline = clock.Now.AddDays(30);
        clock.Now = deadline.AddTicks(ticks);

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task<Exception?> Cancel()
        {
            await start.Task;
            return await Record.ExceptionAsync(() => CancelErasure(fixture, proof));
        }
        async Task<bool> Purge()
        {
            await start.Task;
            return await worker.RunOne(id, cycle, timeout.Token);
        }
        var cancel = Cancel();
        var purge = Purge();
        start.SetResult();
        await Task.WhenAll(cancel, purge).WaitAsync(timeout.Token);
        Assert.Equal(ticks == 0, await purge);
        if (ticks == 0)
        {
            Assert.IsType<ApiFault>(await cancel);
            Assert.Equal("purge", journal.Latest(id)!.Event);
            Assert.True(await worker.RunOne(id, cycle, default));
            Assert.Equal(0L, await Sql("SELECT count(*) FROM access.app_user WHERE id=$1", id));
        }
        else
        {
            Assert.Null(await cancel);
            Assert.Equal("cancel", journal.Latest(id)!.Event);
            clock.Now = deadline.AddDays(1);
            Assert.False(await worker.RunOne(id, cycle, default));
            Assert.Equal("active", await Sql("SELECT state FROM access.app_user WHERE id=$1", id));
            Assert.Equal(book.Space, Assert.Single((await Login()).Actor.WorkspaceIds));
        }
    }
}
