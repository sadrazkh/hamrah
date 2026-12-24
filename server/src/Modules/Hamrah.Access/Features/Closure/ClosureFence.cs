using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed class ClosureFence(IClosureJournal? journal = null) : ICommitObserver
{
    private ClosureRecord? pending;
    private static ApiFault Quarantine => new(503, "closure.quarantine");

    internal void Check(AppUser user)
    {
        var record = journal?.Latest(user.Id);
        if (record == null && user.RevocationEpoch == 0 && user.EvidenceOperation == null &&
            user.ClosureCycle == null) return;
        if (record == null || !Matches(user, record) || record.Event.StartsWith("prepare.", StringComparison.Ordinal))
            throw Quarantine;
    }

    private static bool Matches(AppUser user, ClosureRecord row) =>
        row.Event is not ("prepare.purge" or "purge") &&
        user.RevocationEpoch == row.RevocationEpoch && user.EvidenceOperation == row.OperationId &&
        (row.Event is "close" or "prepare.close"
            ? user.State == "closing" && user.ClosedAt != null && user.ClosureCycle == row.CycleId
            : user.State == "active" && user.ClosedAt == null && user.ClosureCycle == null);

    internal void Prepare(AppUser user, string kind, DateTimeOffset now, Guid? session = null)
    {
        Check(user);
        if (journal == null)
        {
            if (kind == "revoke") return; // Normal non-experimental session revocation.
            throw Quarantine;
        }
        var cycle = kind == "close" ? Guid.CreateVersion7() : user.ClosureCycle;
        var operation = Guid.CreateVersion7();
        var epoch = checked(user.RevocationEpoch + 1);
        pending = new(1, 0, operation, user.Id, cycle, kind, now, epoch, session);
        journal.Append(pending with { Event = "prepare." + kind });
        user.ClosureCycle = kind == "close" ? cycle : null;
        user.RevocationEpoch = epoch;
        user.EvidenceOperation = operation;
    }

    public void AfterCommit()
    {
        if (pending != null) journal!.Append(pending);
    }

    internal ClosureRecord Evidence(Guid principal) => journal?.Latest(principal) ?? throw Quarantine;

    internal void Reconcile(AppUser user)
    {
        var record = Evidence(user.Id);
        if (!Matches(user, record)) throw Quarantine;
        if (record.Event.StartsWith("prepare.", StringComparison.Ordinal))
            journal!.Append(record with { Event = record.Event[8..], Sequence = 0 });
        Check(user);
    }
}

public interface IClosureRecovery
{
    Task Reconcile(Guid principal, CancellationToken ct);
    Task<bool> CanDispatch(Guid principal, long queuedEpoch, CancellationToken ct);
}

internal sealed class ClosureRecovery(AccessDb db, ClosureFence fence, ICommandTransaction transaction)
    : IClosureRecovery
{
    private async Task<AppUser> Lock(Guid principal, CancellationToken ct) =>
        await db.Users.FromSql($"SELECT * FROM access.app_user WHERE id={principal} FOR UPDATE")
            .SingleOrDefaultAsync(ct) ?? throw ApiFault.Unauthorized;

    public Task Reconcile(Guid principal, CancellationToken ct) =>
        transaction.Execute(async token =>
        {
            var user = await Lock(principal, token);
            var row = fence.Evidence(principal);
            if (row.Event == "close" && row.RevocationEpoch > user.RevocationEpoch)
            {
                // Older image: reapply exclusion only. Never reconstruct a challenge or issue credentials.
                user.State = "closing";
                user.ClosedAt = row.OccurredAtUtc;
                user.ClosureCycle = row.CycleId;
                user.EvidenceOperation = row.OperationId;
                user.RevocationEpoch = row.RevocationEpoch;
                user.SecurityStamp = Guid.NewGuid().ToString();
                await Accounts.ReserveSubject(db, principal, row.OccurredAtUtc, token);
                await db.Set<TelegramPair>().Where(p => p.UserId == principal).ExecuteDeleteAsync(token);
                await db.Set<TelegramVoice>().Where(v => v.UserId == principal).ExecuteDeleteAsync(token);
                await db.Set<Session>().Where(s => s.UserId == principal && s.RevokedAt == null)
                    .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, row.OccurredAtUtc), token);
            }
            fence.Reconcile(user);
        }, ct);

    public async Task<bool> CanDispatch(Guid principal, long queuedEpoch, CancellationToken ct)
    {
        var allowed = false;
        await transaction.Execute(async token =>
        {
            var user = await Lock(principal, token);
            fence.Check(user);
            allowed = user.State == "active" && user.ClosedAt == null && user.RevocationEpoch == queuedEpoch;
        }, ct);
        return allowed;
    }
}
