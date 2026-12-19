using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed class GuestStore(AccessDb db, TimeProvider clock) : IGuestStore
{
    public Task<Guid?> Destination(Guid importId, CancellationToken ct) =>
        db.Set<GuestSession>().Where(g => g.Id == importId).Select(g => (Guid?)g.WorkspaceId).SingleOrDefaultAsync(ct);

    public Task<GuestSession?> Lock(Guid importId, CancellationToken ct) =>
        db.Set<GuestSession>().FromSql($"SELECT * FROM access.guest_session WHERE id={importId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

    public Task<GuestLink[]> Links(Guid workspaceId, Guid sourceSpaceId, Guid[] sources, CancellationToken ct) =>
        db.Set<GuestLink>().AsNoTracking().Where(l => l.WorkspaceId == workspaceId &&
            l.SourceSpaceId == sourceSpaceId && sources.Contains(l.SourceId)).ToArrayAsync(ct);

    public void Add(GuestSession session) => db.Add(session);
    public void Add(GuestLink link) => db.Add(link);

    public Task Expire(CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        return db.Set<GuestSession>().Where(g => g.ExpiresAt <= now &&
                (g.State == "preview" || g.State == "approved" || g.State == "staged"))
            .ExecuteUpdateAsync(set => set.SetProperty(g => g.Staging, (string?)null)
                .SetProperty(g => g.State, "expired"), ct);
    }
}
