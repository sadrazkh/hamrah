using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed class AccessCommands(AccessDb db, TimeProvider clock, ClosureFence fence) : IAccessCommands
{
    public async Task AddPersonalSpace(NewWorkspace space, CancellationToken ct)
    {
        // Serialize against account closure. Guest data is not part of this command.
        var user = await db.Users.FromSql(
            $"SELECT * FROM access.app_user WHERE id = {space.OwnerId} FOR UPDATE").SingleOrDefaultAsync(ct);
        if (user is not { State: "active", ClosedAt: null }) throw new InvalidOperationException("Inactive owner.");
        fence.Check(user);
        var now = space.CreatedAt;
        db.Add(new Workspace(space.Id, space.Name, "personal", "Asia/Tehran", "persian", "toman",
            space.Locale, null, now, 1, now));
        db.Add(new Membership(space.Id, Guid.CreateVersion7(), space.OwnerId, "owner", "active", now, null, now));
    }

    public async Task RevokeDevice(Guid userId, Guid deviceId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Transaction required.");
        var user = await db.Users.FromSql(
            $"SELECT * FROM access.app_user WHERE id = {userId} FOR UPDATE").SingleOrDefaultAsync(ct);
        if (user == null) return;
        var now = clock.GetUtcNow();
        var revoked = await db.Set<Session>().Where(s => s.UserId == userId &&
            s.DeviceId == deviceId && s.RevokedAt == null).Select(s => s.Id).ToArrayAsync(ct);
        if (revoked.Length > 0) fence.Prepare(user, "revoke", now, revoked.Length == 1 ? revoked[0] : null);
        await db.Set<Device>().Where(d => d.UserId == userId && d.Id == deviceId && d.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.RevokedAt, now), ct);
        await db.Set<Session>().Where(s => s.UserId == userId && s.DeviceId == deviceId && s.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, now), ct);
    }
}
