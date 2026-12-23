using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts
{
    private IQueryable<Membership> Memberships(Guid owner) =>
        from m in db.Set<Membership>()
        join w in db.Set<Workspace>() on m.WorkspaceId equals w.Id
        where m.UserId == owner && m.State == "active" && m.Role == "owner" && w.ArchivedAt == null
        select m;

    private async Task<Actor> Describe(Session session, CancellationToken ct) =>
        new(session.Id, session.DeviceId!.Value, session.UserId, session.Channel, session.ExpiresAt,
            await Memberships(session.UserId).Select(m => m.WorkspaceId).ToArrayAsync(ct));

    private async Task<Issued> Issue(Session session, CancellationToken ct)
    {
        var now = Now;
        var secret = Secret();
        session.Digest = Digest(secret);
        DateTimeOffset Cap(DateTimeOffset t) => t < session.ExpiresAt ? t : session.ExpiresAt;
        string? refresh = null;
        if (session.Channel == "android")
        {
            refresh = Secret();
            session.AccessUntil = Cap(now.AddMinutes(limits.AccessMinutes));
            session.IdleUntil = Cap(now.AddDays(limits.RefreshDays));
            db.Add(new Grant(Guid.CreateVersion7(), session.Id, Digest(refresh), now, session.IdleUntil.Value));
        }
        else
        {
            session.AccessUntil = session.ExpiresAt;
            session.IdleUntil = Cap(now.AddMinutes(limits.WebIdleMinutes));
        }
        return new(await Describe(session, ct), secret, session.AccessUntil.Value, refresh);
    }

    // Always lock the principal first. A password reset, logout or device revocation must serialize with writes.
    private async Task<Session> LockSession(Guid id, CancellationToken ct)
    {
        var user = await db.Users.FromSql($"""
            SELECT u.* FROM access.app_user u JOIN access.auth_session s ON s.user_id=u.id
            WHERE s.id={id} FOR UPDATE OF u
            """).SingleOrDefaultAsync(ct);
        var session = await db.Set<Session>().FromSql(
            $"SELECT * FROM access.auth_session WHERE id={id} FOR UPDATE").SingleOrDefaultAsync(ct);
        if (user is not { State: "active", ClosedAt: null } || !(user.EmailConfirmed || UsernameOnly(user)) ||
            session is not { RevokedAt: null, DeviceId: not null } || session.UserId != user.Id ||
            session.ExpiresAt <= Now || !(session.IdleUntil > Now) ||
            !session.StampDigest.SequenceEqual(Hash(user.SecurityStamp!)) ||
            !await db.Set<Device>().AnyAsync(d => d.Id == session.DeviceId && d.UserId == user.Id
                && d.Platform == session.Channel && d.RevokedAt == null, ct)) throw ApiFault.Unauthorized;
        fence.Check(user);
        return session;
    }

    // Binding the current access digest makes a retry worthless after any later rotation,
    // including one by an older host that does not maintain these columns.
    private static string? Retry(string token, Guid? attempt, Session session) =>
        attempt is { } id ? Digest($"{token}\n{id:N}\n{session.Digest}") : null;

    /// <summary>
    /// A grant works once. When the reply is lost, the same <paramref name="attempt"/> may repeat that
    /// rotation until its new pair is first used or the window ends. Any other reuse revokes the family.
    /// </summary>
    public async Task<Issued> Rotate(string token, CancellationToken ct, Guid? attempt = null)
    {
        if (token is not { Length: 43 }) throw ApiFault.Unauthorized;
        if (attempt == Guid.Empty) throw ApiFault.Invalid;
        var digest = Digest(token);
        Issued? issued = null;
        await transaction.Execute(async cancel =>
        {
            var id = await db.Set<Grant>().Where(g => g.Digest == digest).Select(g => g.SessionId)
                .SingleOrDefaultAsync(cancel);
            if (id == default) throw ApiFault.Unauthorized;
            var session = await LockSession(id, cancel);
            var grant = await db.Set<Grant>().SingleAsync(g => g.Digest == digest, cancel);
            var now = Now;
            if (grant.UsedAt == null)
            {
                if (session.Channel != "android" || grant.ExpiresAt <= now) throw ApiFault.Unauthorized;
                grant.UsedAt = now;
                session.RetryUntil = attempt == null ? null : now.AddHours(limits.RetryHours);
            }
            else if (attempt != null && session.RetryUntil > now && session.RetryDigest == Retry(token, attempt, session))
            {
                // Retire the undelivered grant so that one pair stays live. Keep the original deadline.
                await db.Set<Grant>().Where(g => g.SessionId == session.Id && g.UsedAt == null)
                    .ExecuteUpdateAsync(set => set.SetProperty(g => g.UsedAt, now), cancel);
            }
            else
            {
                fence.Prepare(db.Users.Local.Single(u => u.Id == session.UserId), "revoke", Now, session.Id);
                db.Entry(session).Property(s => s.RevokedAt).CurrentValue = Now;
                return;
            }
            issued = await Issue(session, cancel);
            session.RetryDigest = Retry(token, attempt, session);
        }, ct);
        return issued ?? throw ApiFault.Unauthorized;
    }

    private async Task<Session> Verify(Credential credential, CancellationToken ct)
    {
        if (credential.Secret is not { Length: 43 }) throw ApiFault.Unauthorized;
        var digest = Digest(credential.Secret);
        var id = await db.Set<Session>().Where(s => s.Digest == digest).Select(s => s.Id).SingleOrDefaultAsync(ct);
        if (id == default) throw ApiFault.Unauthorized;
        var session = await LockSession(id, ct);
        if (session.Digest != digest || session.Channel != credential.Channel || !(session.AccessUntil > Now))
            throw ApiFault.Unauthorized;
        // A working access token proves that the rotation reply arrived. Close its retry.
        if (session.RetryUntil != null) (session.RetryDigest, session.RetryUntil) = (null, null);
        if (session.Channel == "web")
        {
            var next = Now.AddMinutes(limits.WebIdleMinutes);
            session.IdleUntil = next < session.ExpiresAt ? next : session.ExpiresAt;
        }
        return session;
    }

    public async Task<(Actor Actor, Guid Member)> Authorize(Credential credential, Guid workspace, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        if (credential.Channel == "mini") return await AuthorizeMini(credential, workspace, ct);
        var session = await Verify(credential, ct);
        var member = await db.Set<Membership>().FromSql($"""
            SELECT m.* FROM access.membership m JOIN access.workspace w ON w.id=m.workspace_id
            WHERE m.user_id={session.UserId} AND m.workspace_id={workspace} AND m.state='active'
            AND m.role='owner' AND w.archived_at IS NULL FOR SHARE OF m,w
            """).SingleOrDefaultAsync(ct) ?? throw ApiFault.Forbidden;
        return (await Describe(session, ct), member.Id);
    }

    public async Task<Actor> Check(Credential credential, CancellationToken ct)
    {
        Actor? actor = null;
        await transaction.Execute(async t => actor = await Describe(await Verify(credential, t), t), ct);
        return actor!;
    }

    // Every use of a browser and every renewal on Android moves a deadline. Near the absolute
    // expiry the deadline is capped, so the result is then the earliest possible time.
    private DateTimeOffset? LastUsed(Session session)
    {
        var used = session.Channel == "web" ? session.IdleUntil?.AddMinutes(-limits.WebIdleMinutes)
            : session.AccessUntil?.AddMinutes(-limits.AccessMinutes);
        return used < session.CreatedAt ? session.CreatedAt : used;
    }

    public async Task<Installation[]> Devices(Credential credential, CancellationToken ct)
    {
        Installation[] result = [];
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var now = Now;
            var live = await db.Set<Session>().Where(s => s.UserId == session.UserId && s.RevokedAt == null
                    && s.IdleUntil > now && s.ExpiresAt > now && s.DeviceId != null)
                .OrderByDescending(s => s.CreatedAt).ToArrayAsync(token);
            result = live.Select(s => new Installation(s.DeviceId!.Value, s.Channel, s.CreatedAt, s.Id == session.Id,
                s.Id == session.Id ? now : LastUsed(s))).ToArray();
        }, ct);
        return result;
    }

    public Task Revoke(Credential credential, Guid? device, CancellationToken ct) =>
        transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var target = device ?? session.DeviceId!.Value;
            await access.RevokeDevice(session.UserId, target, token);
        }, ct);
}
