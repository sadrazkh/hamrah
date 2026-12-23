using System.Runtime.CompilerServices;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

// Only the locked ownership checks before prepare may produce this per-principal failure.
public sealed class AmbiguousErasureOwnershipException : Exception { }

public interface IClosureErasure
{
    IAsyncEnumerable<(Guid Principal, Guid Cycle)> Due(CancellationToken ct);
    Task<bool> Purge(Guid principal, Guid cycle, Func<Guid[], CancellationToken, Task> eraseWorkspaces, CancellationToken ct);
    Task<bool> Verify(Guid principal, Guid cycle, Func<Guid[], CancellationToken, Task> verifyWorkspaces, CancellationToken ct);
}

internal sealed class ClosureErasure(AccessDb db, TimeProvider clock, ICommandTransaction transaction,
    ClosureFence fence, IClosureJournal? journal = null) : IClosureErasure
{
    private static ApiFault Quarantine => new(503, "closure.quarantine");

    public async IAsyncEnumerable<(Guid Principal, Guid Cycle)> Due([EnumeratorCancellation] CancellationToken ct)
    {
        if (journal == null) yield break;
        var cutoff = clock.GetUtcNow().AddDays(-30);
        var pending = db.Set<ClosureWork>().Select(w => new { Id = w.PrincipalId, Cycle = w.CycleId });
        var candidates = db.Users.Where(u => u.State == "closing" && u.ClosedAt <= cutoff && u.ClosureCycle != null)
            .Select(u => new { u.Id, Cycle = u.ClosureCycle!.Value });
        // An older image may contain due rows without matching independent evidence.
        // Leave them fenced, without starving later verified work behind a full page.
        // Stream one ordered snapshot. The host limits successful verifications in fresh scopes.
        await foreach (var row in pending.Union(candidates).OrderBy(x => x.Id).AsAsyncEnumerable().WithCancellation(ct))
        {
            ct.ThrowIfCancellationRequested();
            var head = journal.Latest(row.Id);
            if (head?.CycleId != row.Cycle || head.Event is not ("close" or "prepare.purge" or "purge"))
                continue;
            yield return (row.Id, row.Cycle);
        }
    }

    private async Task<AppUser?> Lock(Guid principal, CancellationToken ct)
    {
        // This lock also serializes retries after the principal row has been removed.
        await db.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({principal.ToString()}, 14))", ct);
        return await db.Users.FromSql($"SELECT * FROM access.app_user WHERE id={principal} FOR UPDATE")
            .SingleOrDefaultAsync(ct);
    }

    private async Task<Guid[]> Owned(Guid owner, CancellationToken ct)
    {
        var links = await db.Set<Membership>().FromSql(
            $"SELECT * FROM access.membership WHERE user_id={owner} ORDER BY workspace_id FOR UPDATE")
            .ToArrayAsync(ct);
        if (links.Length == 0 || links.Any(m => m.Role != "owner" || m.State != "active" || m.EndedAt != null))
            throw new AmbiguousErasureOwnershipException();
        var ids = links.Select(m => m.WorkspaceId).ToArray();
        var spaces = await db.Set<Workspace>().FromSql(
            $"SELECT * FROM access.workspace WHERE id=ANY({ids}) ORDER BY id FOR UPDATE").ToArrayAsync(ct);
        if (spaces.Length != ids.Length || spaces.Any(w => w.Kind != "personal") ||
            await db.Set<Membership>().AnyAsync(m => ids.Contains(m.WorkspaceId) && m.UserId != owner, ct) ||
            await db.Set<GuestSession>().AnyAsync(g => (g.OwnerId == owner) != ids.Contains(g.WorkspaceId), ct))
            throw new AmbiguousErasureOwnershipException();
        return ids;
    }

    public async Task<bool> Purge(Guid principal, Guid cycle, Func<Guid[], CancellationToken, Task> eraseWorkspaces,
        CancellationToken ct)
    {
        if (journal == null || principal == default || cycle == default) return false;
        var committed = false;
        await transaction.Execute(async token =>
        {
            var user = await Lock(principal, token);
            var row = journal.Latest(principal);
            if (user == null)
            {
                committed = row?.CycleId == cycle && row.Event is "prepare.purge" or "purge";
                return;
            }
            if (user.State != "closing" || user.ClosureCycle != cycle || user.ClosedAt is not { } since) return;
            if (row == null || row.CycleId != cycle || row.Event is not ("close" or "prepare.purge" or "purge"))
                throw Quarantine;
            var now = clock.GetUtcNow();
            if (now < since.AddDays(30)) return;
            if (row.Event == "close")
            {
                fence.Check(user);
                if (now < row.OccurredAtUtc.AddDays(30)) return;
            }
            else if (row.RevocationEpoch != user.RevocationEpoch + 1 || now < row.OccurredAtUtc)
                throw Quarantine;

            var ids = await Owned(principal, token);
            if (row.Event == "close")
            {
                row = new(1, 0, Guid.CreateVersion7(), principal, cycle, "prepare.purge", now,
                    checked(row.RevocationEpoch + 1), null);
                journal.Append(row);
            }
            // These IDs exist only until independent verification. Never store them in the recovery journal.
            var operation = row.OperationId;
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO access.closure_work(principal_id,cycle_id,operation_id,workspaces,transaction_id)
                VALUES ({principal},{cycle},{operation},{ids},pg_current_xact_id()::text)
                """, token);
            await eraseWorkspaces(ids.ToArray(), token);
            await EraseOwner(principal, ids, token);
            committed = true;
        }, ct);
        return committed;
    }

    private async Task EraseOwner(Guid owner, Guid[] spaces, CancellationToken ct)
    {
        await db.Set<TelegramRegistration>().Where(r => r.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<TelegramPair>().Where(p => p.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<TelegramVoice>().Where(v => v.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<GuestLink>().Where(g => spaces.Contains(g.WorkspaceId)).ExecuteDeleteAsync(ct);
        await db.Set<GuestSession>().Where(g => g.OwnerId == owner && spaces.Contains(g.WorkspaceId))
            .ExecuteDeleteAsync(ct);
        await db.Set<Challenge>().Where(c => c.OwnerId == owner).ExecuteDeleteAsync(ct);
        await db.Set<Grant>().Where(g => db.Set<Session>().Any(s => s.UserId == owner && s.Id == g.SessionId))
            .ExecuteDeleteAsync(ct);
        await db.Set<Session>().Where(s => s.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<Device>().Where(d => d.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<IdentityUserClaim<Guid>>().Where(c => c.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<IdentityUserToken<Guid>>().Where(t => t.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<IdentityUserPasskey<Guid>>().Where(p => p.UserId == owner).ExecuteDeleteAsync(ct);
        await db.Set<IdentityUserLogin<Guid>>().Where(l => l.UserId == owner).ExecuteDeleteAsync(ct);
        if (await db.Set<Membership>().Where(m => m.UserId == owner && spaces.Contains(m.WorkspaceId))
                .ExecuteDeleteAsync(ct) != spaces.Length ||
            await db.Set<Workspace>().Where(w => spaces.Contains(w.Id)).ExecuteDeleteAsync(ct) != spaces.Length ||
            await db.Users.Where(u => u.Id == owner && u.State == "closing").ExecuteDeleteAsync(ct) != 1)
            throw Quarantine;
    }

    public async Task<bool> Verify(Guid principal, Guid cycle, Func<Guid[], CancellationToken, Task> verifyWorkspaces,
        CancellationToken ct)
    {
        if (journal == null || principal == default || cycle == default) return false;
        var verified = false;
        await transaction.Execute(async token =>
        {
            if (await Lock(principal, token) != null) return;
            var row = journal.Latest(principal);
            if (row?.CycleId != cycle || row.Event is not ("prepare.purge" or "purge")) return;
            var work = await db.Set<ClosureWork>().SingleOrDefaultAsync(w => w.PrincipalId == principal, token);
            if (work == null)
            {
                if (row.Event != "purge") throw Quarantine;
                verified = true;
                return;
            }
            var ids = work.Workspaces;
            if (work.OperationId != row.OperationId || work.CycleId != cycle || ids.Length == 0 ||
                await db.Set<Workspace>().AnyAsync(w => ids.Contains(w.Id), token) ||
                await db.Set<Challenge>().AnyAsync(c => c.OwnerId == principal, token))
                throw Quarantine;
            await verifyWorkspaces(ids.ToArray(), token);
            if (row.Event == "prepare.purge")
                journal.Append(row with { Sequence = 0, Event = "purge" });
            db.Remove(work);
            verified = true;
        }, ct);
        return verified;
    }
}
