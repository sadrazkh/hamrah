using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts
{
    private async Task<(AppUser User, TelegramPair Pair, Membership Member)> MiniOwner(
        long subject, CancellationToken ct)
    {
        var user = await db.Users.FromSql($"""
            SELECT u.* FROM access.app_user u JOIN access.telegram_pair p ON p.user_id=u.id
            WHERE p.subject={subject} AND p.linked_at IS NOT NULL FOR UPDATE OF u
            """).SingleOrDefaultAsync(ct);
        if (user is not { State: "active", ClosedAt: null, SecurityStamp: not null } ||
            !(user.EmailConfirmed || UsernameOnly(user) || user.TelegramOrigin)) throw ApiFault.Unauthorized;
        fence.Check(user);
        var pair = await LockPair(user.Id, ct);
        if (pair?.Subject != subject || pair.LinkedAt == null) throw ApiFault.Unauthorized;
        var members = await db.Set<Membership>().FromSql($"""
            SELECT m.* FROM access.membership m JOIN access.workspace w ON w.id=m.workspace_id
            WHERE m.user_id={user.Id} AND m.state='active' AND m.role='owner'
            AND w.kind='personal' AND w.archived_at IS NULL FOR SHARE OF m,w
            """).Take(2).ToListAsync(ct);
        if (members.Count != 1) throw ApiFault.Unauthorized;
        return (user, pair, members[0]);
    }

    public async Task<MiniAccess> ExchangeMini(long subject, long authDate, CancellationToken ct, long? botId = null,
        bool drafts = false)
    {
        MiniAccess? result = null;
        await transaction.Execute(async token =>
        {
            var (user, pair, member) = await MiniOwner(subject, token);
            if (pair.BotId != null && pair.BotId != botId) throw ApiFault.Unauthorized;
            if (drafts && (pair.BotId == null || !MatchesBot(pair) || pair.DraftsEnabledAt is not { } consent ||
                authDate <= consent.ToUnixTimeSeconds())) throw ApiFault.Forbidden;
            var now = Now;
            // Under the pair lock only a strictly newer signed second can rotate this session.
            // No future skew: a re-pair cannot resurrect a previously accepted launch.
            if (authDate <= pair.LinkedAt!.Value.ToUnixTimeSeconds() || authDate <= pair.MiniAuthDate ||
                authDate > now.ToUnixTimeSeconds() || authDate < now.ToUnixTimeSeconds() - 120)
                throw ApiFault.Unauthorized;
            if (pair.MiniId is Guid prior) fence.Prepare(user, "revoke", now, prior);
            var secret = Secret();
            pair.MiniAuthDate = authDate;
            pair.MiniDigest = drafts ? DraftDigest(secret) : Digest(secret);
            pair.MiniExpiresAt = now.AddMinutes(5);
            pair.MiniId = Guid.CreateVersion7();
            pair.MiniStamp = Digest(user.SecurityStamp!);
            pair.MiniWorkspace = member.WorkspaceId;
            result = new(member.WorkspaceId, secret, pair.MiniExpiresAt.Value);
        }, ct);
        return result!;
    }

    private static string DraftDigest(string secret) => Digest("mini-drafts:" + secret);

    public async Task<MiniCardSession> OpenMiniCards(string secret, Guid workspace, long botId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        if (secret.Length != 43) throw ApiFault.Unauthorized;
        var (actor, member, pair) = await CheckMini(DraftDigest(secret), workspace, ct);
        if (pair.BotId != botId || !MatchesBot(pair) || pair.DraftsEnabledAt is not { } consent ||
            pair.MiniAuthDate is not long launch || launch <= consent.ToUnixTimeSeconds()) throw ApiFault.Forbidden;
        draftPair = pair;
        var cards = pair.DraftCards is { } data
            ? System.Text.Json.JsonSerializer.Deserialize<TelegramDraftCard[]>(data)! : [];
        var space = await db.Set<Workspace>().SingleAsync(w => w.Id == workspace, ct);
        var now = Now;
        return new(actor.SessionId, new(workspace, member, space.TimeZone, space.Locale), now,
            cards.Where(c => c.Expires > now && c.Workspace == workspace &&
            c.Member == member).ToArray());
    }

    private async Task<(Actor Actor, Guid Member)> AuthorizeMini(Credential credential, Guid workspace, CancellationToken ct)
    {
        if (credential.Secret is not { Length: 43 }) throw ApiFault.Unauthorized;
        var (actor, member, _) = await CheckMini(Digest(credential.Secret), workspace, ct);
        return (actor, member);
    }

    private async Task<(Actor Actor, Guid Member, TelegramPair Pair)> CheckMini(string digest, Guid workspace, CancellationToken ct)
    {
        var subject = await db.Set<TelegramPair>().Where(p => p.MiniDigest == digest)
            .Select(p => p.Subject).SingleOrDefaultAsync(ct) ?? throw ApiFault.Unauthorized;
        var (user, pair, member) = await MiniOwner(subject, ct);
        if (pair.MiniDigest != digest || pair.MiniExpiresAt is not { } expiry || expiry <= Now ||
            pair.MiniStamp != Digest(user.SecurityStamp!) || pair.MiniId is not { } id)
            throw ApiFault.Unauthorized;
        if (pair.MiniWorkspace != workspace || member.WorkspaceId != workspace) throw ApiFault.Forbidden;
        return (new(id, id, user.Id, "mini", expiry, [workspace]), member.Id, pair);
    }
}
