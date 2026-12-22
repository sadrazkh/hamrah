using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task SavingsCapacityIsSharedAndCorrectionsReverseAtomically()
    {
        var b = await BookSetup();
        var from = await b.Open("bank", "1000000");
        var to = await b.Open("cash", "0");
        var transfer = Transfer(from, to, amount: "300000");
        Assert.Equal("accepted", (await b.Push(transfer)).Status);
        async Task<Guid> Line(Guid entry, Guid account) => (Guid)(await Sql(
            "SELECT id FROM finance.posting WHERE workspace_id=$1 AND entry_id=$2 AND account_id=$3",
            b.Space, entry, account))!;
        var line = await Line(transfer.EntityId, to.Id);
        Command Goal(string target) => Make("CreateGoal", new { title = "Save", source = "finance", unit = "IRR", target });
        Command Bind(Guid goal, Guid account) => Make("BindSavingGoal", new { accountId = account, goalVersion = "1" }, goal);
        Command Share(Guid goal, Guid posting, string amount, string version = "1") =>
            Make("AllocateSaving", new { postingId = posting, amount }, goal, version);
        Assert.NotEqual("accepted", (await b.Push(Goal("0"))).Status);
        var address2 = $"{Guid.NewGuid():N}@example.invalid";
        await Run(a => a.Request(new(address2, "register"), default));
        await Run(a => a.Complete(new(address2, "register", mail.Code, password), default));
        var login = await Call(a => a.Login(new(address2, password, "android"), default));
        var key = new Credential("android", login.AccessToken);
        var space = Assert.Single(login.Actor.WorkspaceIds);
        var snap = await Stream(r => r.Snapshot(key, space, null, default));
        var other = new Book(this, key, space,
            System.Text.Json.JsonSerializer.SerializeToElement(snap, Wire.Options).GetProperty("epoch").GetGuid());
        var foreign = await other.Open("bank", "0");
        async Task<Guid> Setup(Guid account)
        {
            var goal = Goal("1000000");
            Assert.Equal("accepted", (await b.Push(goal)).Status);
            Assert.NotEqual("accepted", (await other.Push(Bind(goal.EntityId, foreign.Id))).Status);
            Assert.NotEqual("accepted", (await b.Push(Bind(goal.EntityId, foreign.Id))).Status);
            Assert.Equal("accepted", (await b.Push(Bind(goal.EntityId, account))).Status);
            Assert.NotEqual("accepted", (await b.Push(Bind(goal.EntityId, account))).Status);
            return goal.EntityId;
        }
        var a = await Setup(to.Id);
        var c = await Setup(to.Id);
        var debit = await Setup(from.Id);
        Assert.NotEqual("accepted", (await b.Push(Share(a, line, "-1"))).Status);
        Assert.NotEqual("accepted", (await b.Push(Share(debit, line, "1"))).Status);
        Assert.Equal("accepted", (await b.Push(Share(debit, await Line(transfer.EntityId, from.Id), "-100000"))).Status);
        var race = await Task.WhenAll(b.Push(Share(a, line, "200000")), b.Push(Share(c, line, "200000")));
        var winner = Assert.Single(race, x => x.Status == "accepted").EntityId!.Value;
        Assert.Single(race, x => x.Code == "saving.capacity");
        var correct = Make("CorrectEntry", new { effectiveEntryId = transfer.EntityId, amount = "100000",
            currency = "IRR" }, transfer.EntityId, "1");
        await using var lifetime = root.CreateAsyncScope();
        var sp = lifetime.ServiceProvider;
        async Task Fail() => await sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
        {
            var (actor, member) = await sp.GetRequiredService<IAccounts>().Authorize(b.Key, b.Space, ct);
            var scope = await sp.GetRequiredService<IStream>().Open(b.Space, member, actor.DeviceId, ct);
            var effect = await sp.GetRequiredService<IFinance>().Apply(scope, correct, false, ct);
            Assert.Equal(2, effect.Changes.Count(x => x.Kind == "saving_allocation"));
            await sp.GetServices<IParticipant>().Single(p => p.Order == 16).Context.SaveChangesAsync(ct);
            throw new InvalidOperationException("abort");
        }, default);
        Assert.Equal("abort", (await Assert.ThrowsAsync<InvalidOperationException>(Fail)).Message);
        Assert.Equal(300000m, await b.Balance(to));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.receipt WHERE operation_id=$1", correct.OperationId));
        async Task<string?> Progress(Guid id)
        {
            await using var read = root.CreateAsyncScope();
            var image = await read.ServiceProvider.GetRequiredService<IFinance>().Snapshot(b.Space, default);
            return image.Single(x => x.Kind == "saving_goal" && x.Id == id).Value!.Value.GetProperty("progress").GetString();
        }
        Assert.Equal("200000", await Progress(winner));
        Assert.Equal("-100000", await Progress(debit));
        Assert.Equal("accepted", (await b.Push(correct)).Status);
        Assert.Equal("0", await Progress(winner));
        Assert.Equal("0", await Progress(debit));
        Assert.NotEqual("accepted", (await b.Push(Share(winner, line, "1", "3"))).Status);
        var latest = (Guid)(await Sql("SELECT id FROM finance.entry WHERE workspace_id=$1 AND replaces_id=$2",
            b.Space, transfer.EntityId))!;
        var replacement = Share(winner, await Line(latest, to.Id), "100000", "3");
        Assert.Equal("accepted", (await b.Push(replacement)).Status);
        Assert.Equal("accepted", (await b.Push(replacement)).Status);
        Assert.Equal("100000", await Progress(winner));
        Assert.Equal("accepted", (await b.Push(Make("CancelEntry", new { effectiveEntryId = latest }, transfer.EntityId, "2"))).Status);
        Assert.Equal("0", await Progress(winner));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE workspace_id=$1 AND kind='income'", b.Space));
    }
}
