using System.Globalization;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts
{
    private const int EnrollmentTerms = 1;
    private const long LegacyBot = long.MaxValue;
    private long? ConfiguredBot => long.TryParse(configuration?["Telegram:BotId"], NumberStyles.None,
        CultureInfo.InvariantCulture, out var value) && value > 0 ? value : null;

    private bool MatchesBot(TelegramPair pair) => pair.BotId == null || pair.BotId == ConfiguredBot;

    // Pairing already owns the principal row. Never wait here behind a concurrent returning sender.
    private static async Task TrySubjectLock(AccessDb db, long subject, CancellationToken ct)
    {
        if (!await db.Database.SqlQuery<bool>($"SELECT pg_try_advisory_xact_lock({subject}) AS \"Value\"")
                .SingleAsync(ct)) throw Unavailable;
    }

    internal static async Task ReserveSubject(AccessDb db, Guid owner, DateTimeOffset now, CancellationToken ct)
    {
        var pair = await db.Set<TelegramPair>().FromSql($"SELECT * FROM access.telegram_pair WHERE user_id={owner} FOR UPDATE")
            .AsNoTracking().SingleOrDefaultAsync(ct);
        if (pair?.LinkedAt == null || pair.Subject is not { } subject) return;
        await TrySubjectLock(db, subject, ct);
        var registration = await db.Set<TelegramRegistration>().FindAsync([subject], ct);
        if (registration == null)
        {
            registration = new TelegramRegistration { Subject = subject, LastUpdate = 1, Terms = EnrollmentTerms };
            db.Add(registration);
        }
        if (registration.UserId != null && registration.UserId != owner) throw Unavailable;
        registration.UserId = owner;
        registration.BotId = pair.BotId ?? LegacyBot;
        registration.OfferDigest = null;
        registration.AcceptedUpdate = null;
        registration.AcceptedDigest = null;
        registration.ExpiresAt = now;
    }

    private async Task<TelegramEnrollment?> Resume(long bot, long subject, CancellationToken ct)
    {
        var owner = await db.Users.FromSql($"""
            SELECT u.* FROM access.app_user u JOIN access.telegram_pair p ON p.user_id=u.id
            WHERE p.subject={subject} AND p.linked_at IS NOT NULL AND p.bot_id={bot}
            FOR UPDATE OF u
            """).SingleOrDefaultAsync(ct);
        if (owner is not { State: "active", ClosedAt: null }) return null;
        fence.Check(owner);
        var pair = await LockPair(owner.Id, ct);
        if (pair?.Subject != subject || pair.BotId != bot || pair.LinkedAt == null) return null;
        var ids = await Memberships(owner.Id).Select(m => m.WorkspaceId).Take(2).ToArrayAsync(ct);
        if (ids.Length != 1) return null;
        var linked = owner.PasswordHash != null && (owner.EmailConfirmed || UsernameOnly(owner));
        return new(linked ? "linked" : "sole", OwnerId: owner.Id, WorkspaceId: ids[0]);
    }

    public async Task<bool> CanReply(long botId, long subject, Guid ownerId, CancellationToken ct)
    {
        var allowed = false;
        await transaction.Execute(async token =>
            allowed = (await Resume(botId, subject, token))?.OwnerId == ownerId, ct);
        return allowed;
    }

    private static string OfferProof(long bot, long subject, string offer) =>
        Digest(FormattableString.Invariant($"enroll/{EnrollmentTerms}/{bot}/{subject}/{offer}"));

    public async Task<TelegramEnrollment?> Enroll(long botId, long subject, long update, long sent, string action,
        string? offer, string locale, CancellationToken ct)
    {
        if (botId is <= 0 or LegacyBot || subject is <= 0 or > 4503599627370495 || update <= 0 ||
            locale is not ("fa-IR" or "en") || action is not ("start" or "accept" or "decline") ||
            (action == "start" ? offer != null : offer is not { Length: 43 })) return null;
        TelegramEnrollment? result = null;
        await transaction.Execute(async token =>
        {
            await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({subject})", token);
            var now = Now;
            if (sent < now.ToUnixTimeSeconds() - 120 || sent > now.ToUnixTimeSeconds() + 5) return;
            // Retain a short replay fence after expiry. Bound registrations never expire here.
            var stale = now.AddMinutes(-5);
            await db.Set<TelegramRegistration>().Where(r => r.Subject == subject && r.UserId == null &&
                r.ExpiresAt < stale).ExecuteDeleteAsync(token);
            var registration = await db.Set<TelegramRegistration>().FindAsync([subject], token);
            if (registration != null && registration.BotId != botId) return;
            if (registration?.UserId != null ||
                await db.Set<TelegramPair>().AnyAsync(p => p.Subject == subject && p.LinkedAt != null, token))
            {
                var current = await Resume(botId, subject, token);
                if (current == null) return;
                if (action == "accept" && registration?.AcceptedUpdate == update &&
                    registration.AcceptedDigest == Digest("accepted/" + OfferProof(botId, subject, offer!)))
                {
                    result = current with { Replay = true };
                    return;
                }
                if (action != "start" || update <= registration?.LastUpdate) return;
                if (registration == null)
                {
                    registration = new TelegramRegistration { Subject = subject, BotId = botId, UserId = current.OwnerId,
                        Terms = EnrollmentTerms, ExpiresAt = now };
                    db.Add(registration);
                }
                registration.LastUpdate = update;
                result = current;
                return;
            }

            if (update <= registration?.LastUpdate) return;
            if (action == "start")
            {
                if (registration == null)
                {
                    registration = new TelegramRegistration { Subject = subject, BotId = botId };
                    db.Add(registration);
                }
                var challenge = Secret();
                registration.OfferDigest = OfferProof(botId, subject, challenge);
                registration.LastUpdate = update;
                registration.Terms = EnrollmentTerms;
                registration.ExpiresAt = now.AddMinutes(5);
                result = new("offered", challenge);
                return;
            }
            if (registration == null || registration.ExpiresAt <= now || registration.Terms != EnrollmentTerms ||
                registration.OfferDigest != OfferProof(botId, subject, offer!)) return;
            registration.OfferDigest = null;
            registration.LastUpdate = update;
            if (action == "decline")
            {
                registration.ExpiresAt = now;
                result = new("declined");
                return;
            }
            var owner = Guid.CreateVersion7();
            var user = new AppUser { Id = owner, UserName = owner.ToString(), CreatedAt = now,
                Locale = locale, TelegramOrigin = true };
            if (!(await users.CreateAsync(user)).Succeeded) throw Unavailable;
            var space = new NewWorkspace(Guid.CreateVersion7(), owner, "Personal", locale, now);
            await access.AddPersonalSpace(space, token);
            sync.Start(space, Guid.CreateVersion7());
            registration.UserId = owner;
            registration.AcceptedUpdate = update;
            registration.AcceptedDigest = Digest("accepted/" + OfferProof(botId, subject, offer!));
            db.Add(new TelegramPair { UserId = owner, BotId = botId, Subject = subject, LinkedAt = now, ExpiresAt = now });
            result = new("sole", OwnerId: owner, WorkspaceId: space.Id);
        }, ct);
        return result;
    }
}
