using System.Security.Cryptography;
using Hamrah.Access;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private readonly FixtureJournal journal = new();

    private sealed class FixtureJournal : IClosureJournal
    {
        private readonly byte[] key = RandomNumberGenerator.GetBytes(32);
        private readonly string ledger = Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".events");
        private readonly string head = Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".checkpoint");
        private FileClosureJournal? store;
        public bool InterruptCommit { get; set; }
        public string Evidence => File.ReadAllText(ledger);
        public void Replace(string text) => File.WriteAllText(ledger, text);
        public void Restart() => store = new FileClosureJournal(ledger, head, key);
        public ClosureRecord? Latest(Guid principal) => store?.Latest(principal);
        public void Append(ClosureRecord row)
        {
            if (store == null)
            {
                store = new FileClosureJournal(ledger, head, key);
                store.InitializeEmpty();
            }
            if (InterruptCommit && !row.Event.StartsWith("prepare.", StringComparison.Ordinal))
                throw new IOException("Synthetic interruption after local commit.");
            store.Append(row);
        }
    }

    private async Task RecoverClosure(Guid principal)
    {
        await using var lifetime = root.CreateAsyncScope();
        await lifetime.ServiceProvider.GetRequiredService<IClosureRecovery>().Reconcile(principal, default);
    }

    private async Task<bool> Dispatch(Guid principal, long epoch)
    {
        await using var lifetime = root.CreateAsyncScope();
        return await lifetime.ServiceProvider.GetRequiredService<IClosureRecovery>().CanDispatch(principal, epoch, default);
    }

    [Fact]
    public async Task ClosureEvidenceQuarantinesFailedLocalWriteAndConflictingReceipts()
    {
        await Register();
        var login = await Login();
        var id = login.Actor.UserId;
        await using (var lifetime = root.CreateAsyncScope())
        {
            var services = lifetime.ServiceProvider;
            var access = services.GetServices<Hamrah.Persistence.IParticipant>().Single(p => p.Order == 10).Context;
            access.SavingChanges += (_, _) =>
            {
                if (journal.Latest(id) != null) throw new IOException("Synthetic failure after prepare.");
            };
            await Assert.ThrowsAsync<IOException>(() => services.GetRequiredService<IAccountSuspension>()
                .Suspend(new("android", login.AccessToken), new(password, true, UndoCode()), default));
        }
        var pending = journal.Latest(id)!;
        Assert.Equal("prepare.close", pending.Event);
        Assert.Equal("active", await Sql("SELECT state FROM access.app_user WHERE id=$1", id));
        await Assert.ThrowsAsync<ApiFault>(() => Check(login));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => RecoverClosure(id));
        journal.Append(pending with { Sequence = 0 });
        Assert.Equal(1, journal.Latest(id)!.Sequence);
        Assert.Throws<ApiFault>(() => journal.Append(pending with { Sequence = 0, CycleId = Guid.NewGuid() }));
        journal.Replace("");
        await Assert.ThrowsAsync<ApiFault>(() => Dispatch(id, 0));
    }

    [Fact]
    public async Task ClosureEvidenceRejectsPreCloseImagesAndReappliesOnlyExclusion()
    {
        await Register();
        var login = await Login();
        var id = login.Actor.UserId;
        var code = UndoCode();
        await using (var lifetime = root.CreateAsyncScope())
            await lifetime.ServiceProvider.GetRequiredService<IAccountSuspension>()
                .Suspend(new("android", login.AccessToken), new(password, true, code), default);
        await Sql("""
            UPDATE access.app_user SET state='active', closed_at=NULL, revocation_epoch=0,
                evidence_operation=NULL, closure_cycle=NULL WHERE id=$1
            """, id);
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await RecoverClosure(id);
        await RecoverClosure(id);
        Assert.Equal("closing", await Sql("SELECT state FROM access.app_user WHERE id=$1", id));
        await using var retry = root.CreateAsyncScope();
        await Assert.ThrowsAsync<ApiFault>(() => retry.ServiceProvider.GetRequiredService<IAccountSuspension>()
            .Cancel(new(password, code, Email: address), default));
        Assert.False(await Dispatch(id, 1));
    }

    [Fact]
    public async Task ClosureEvidenceRecoversCommittedIntentAndStopsRevivedGrants()
    {
        await Register();
        var login = await Login();
        var id = login.Actor.UserId;
        var code = UndoCode();
        Assert.True(await Dispatch(id, 0));
        await Sql("""
            INSERT INTO access.telegram_pair(user_id, subject, expires_at, linked_at, attempts, mini_id, mini_digest)
            VALUES ($1, $2, now(), now(), 0, gen_random_uuid(), $3)
            """, id, Random.Shared.NextInt64(10000000000, 20000000000), Guid.NewGuid().ToString());
        await Sql("INSERT INTO access.telegram_voice(user_id,day,used) VALUES ($1,current_date,1)", id);
        journal.InterruptCommit = true;
        await using (var lifetime = root.CreateAsyncScope())
            await Assert.ThrowsAsync<IOException>(() => lifetime.ServiceProvider.GetRequiredService<IAccountSuspension>()
                .Suspend(new("android", login.AccessToken), new(password, true, code), default));
        Assert.Equal("prepare.close", journal.Latest(id)!.Event);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_pair WHERE user_id=$1", id));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_voice WHERE user_id=$1", id));
        Assert.DoesNotContain(code, journal.Evidence);
        Assert.DoesNotContain(address, journal.Evidence);
        await Assert.ThrowsAsync<ApiFault>(() => Dispatch(id, 0));
        journal.InterruptCommit = false;
        journal.Restart();
        await RecoverClosure(id);
        await RecoverClosure(id);
        Assert.False(await Dispatch(id, 1));
        Assert.Equal(2, journal.Latest(id)!.Sequence);
        journal.InterruptCommit = true;
        await using (var lifetime = root.CreateAsyncScope())
            await Assert.ThrowsAsync<IOException>(() => lifetime.ServiceProvider.GetRequiredService<IAccountSuspension>()
                .Cancel(new(password, code, Email: address), default));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        journal.InterruptCommit = false;
        await RecoverClosure(id);
        Assert.False(await Dispatch(id, 0));
        Assert.True(await Dispatch(id, 2));
        await Assert.ThrowsAsync<ApiFault>(() => Check(login));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(login.RefreshToken!, default)));
        var fresh = await Login();
        await Run(a => a.Revoke(new("android", fresh.AccessToken), null, default));
        var last = journal.Latest(id)!;
        Assert.Equal("revoke", last.Event);
        Assert.Equal(fresh.Actor.SessionId, last.SessionIdIfScoped);
        Assert.False(await Dispatch(id, 2));
        await Assert.ThrowsAsync<ApiFault>(() => Check(fresh));
        var evidence = journal.Evidence;
        journal.Replace(string.Join("\n", evidence.Split('\n').Where((_, i) => i != 2)));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        journal.Replace(evidence);
        await Sql("UPDATE access.app_user SET revocation_epoch=0, evidence_operation=NULL WHERE id=$1", id);
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => RecoverClosure(id));
    }
}
