using System.Security.Cryptography;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts : ITelegram
{
    private Task<TelegramPair?> LockPair(Guid owner, CancellationToken ct) =>
        db.Set<TelegramPair>().FromSql($"SELECT * FROM access.telegram_pair WHERE user_id={owner} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

    private static ApiFault Unavailable => new(409, "telegram.unavailable");

    public async Task<TelegramState> Status(Credential credential, CancellationToken ct)
    {
        TelegramState state = new(null, false);
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var pair = await LockPair(session.UserId, token);
            if (pair?.LinkedAt != null || pair?.SessionId == session.Id && pair.ExpiresAt > Now)
                state = new(pair.Subject?.ToString(), pair.LinkedAt != null, pair.TodayEnabledAt != null, pair.DraftsEnabledAt != null);
        }, ct);
        return state;
    }

    public Task SetToday(Credential credential, TelegramConsent consent, CancellationToken ct) =>
        SetConsent(credential, consent, drafts: false, ct);

    public Task SetDrafts(Credential credential, TelegramConsent consent, CancellationToken ct) =>
        SetConsent(credential, consent, drafts: true, ct);

    private async Task SetConsent(Credential credential, TelegramConsent consent, bool drafts, CancellationToken ct)
    {
        if (consent.Password.Length is < 15 or > 128) throw ApiFault.Invalid;
        var ok = false;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var pair = await LockPair(session.UserId, token);
            if (pair?.LinkedAt == null || pair.Subject.ToString() != consent.Subject) throw Unavailable;
            if (!await ProvePassword(db.Users.Local.Single(u => u.Id == session.UserId), consent.Password)) return;
            if (drafts)
            {
                pair.DraftsEnabledAt = consent.Enabled ? Now : null;
                pair.DraftCards = null;
                await DropVoice(session.UserId, token);
            }
            else pair.TodayEnabledAt = consent.Enabled ? Now : null;
            ok = true;
        }, ct);
        if (!ok) throw ApiFault.Forbidden;
    }

    public async Task<TelegramOwner?> TakeToday(long subject, long message, long sent, CancellationToken ct)
    {
        var access = await TakeMessage(subject, message, sent, drafts: false, ct);
        return access?.Owner;
    }

    private TelegramPair? draftPair;

    public async Task<TelegramDraftSession?> TakeDraft(long subject, long message, long sent, CancellationToken ct)
    {
        var access = await TakeMessage(subject, message, sent, drafts: true, ct);
        if (access == null) return null;
        draftPair = access.Value.Pair;
        var cards = draftPair.DraftCards is { } data ? JsonSerializer.Deserialize<TelegramDraftCard[]>(data)! : [];
        return new(access.Value.Owner, cards.Where(c => c.Expires > Now).ToArray());
    }

    public void StoreDraftCards(TelegramDraftCard[] cards)
    {
        // Two drafts of one message and one income.
        if (draftPair == null || db.Database.CurrentTransaction == null || cards.Length > 3)
            throw new InvalidOperationException("Draft access required.");
        draftPair.DraftCards = cards.Length == 0 ? null : JsonSerializer.Serialize(cards);
    }

    private async Task<(TelegramOwner Owner, TelegramPair Pair)?> TakeMessage(
        long subject, long message, long sent, bool drafts, CancellationToken ct)
    {
        var now = Now.ToUnixTimeSeconds();
        if (message <= 0 || sent < now - 120 || sent > now + 5 ||
            await OpenPair(subject, drafts, ct) is not { } access) return null;
        var pair = access.Pair;
        var consentAt = drafts ? pair.DraftsEnabledAt : pair.TodayEnabledAt;
        var lastMessage = drafts ? pair.LastDraftMessageId : pair.LastMessageId;
        if (sent <= consentAt!.Value.ToUnixTimeSeconds() || message <= lastMessage) return null;
        if (drafts) pair.LastDraftMessageId = message;
        else pair.LastMessageId = message;
        return access;
    }

    // Locks the principal, then its pair, and requires the matching consent and one personal workspace.
    private async Task<(TelegramOwner Owner, TelegramPair Pair)?> OpenPair(long subject, bool drafts, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        var user = await db.Users.FromSql($"""
            SELECT u.* FROM access.app_user u JOIN access.telegram_pair p ON p.user_id=u.id
            WHERE p.subject={subject} AND p.linked_at IS NOT NULL
            AND (CASE WHEN {drafts} THEN p.drafts_enabled_at ELSE p.today_enabled_at END) IS NOT NULL
            FOR UPDATE OF u
            """).SingleOrDefaultAsync(ct);
        if (user is not { State: "active", ClosedAt: null }) return null;
        fence.Check(user);
        var pair = await LockPair(user.Id, ct);
        if (pair?.Subject != subject || pair.LinkedAt == null || !MatchesBot(pair) ||
            (drafts ? pair.DraftsEnabledAt : pair.TodayEnabledAt) == null) return null;
        var members = await db.Set<Membership>().FromSql($"""
            SELECT m.* FROM access.membership m JOIN access.workspace w ON w.id=m.workspace_id
            WHERE m.user_id={user.Id} AND m.state='active' AND m.role='owner'
            AND w.kind='personal' AND w.archived_at IS NULL FOR SHARE OF m,w
            """).Take(2).ToListAsync(ct);
        if (members.Count != 1) return null;
        var member = members[0];
        var space = await db.Set<Workspace>().SingleAsync(w => w.Id == member.WorkspaceId, ct);
        return (new(space.Id, member.Id, space.TimeZone, space.Locale), pair);
    }

    public async Task<string> Start(Credential credential, CancellationToken ct)
    {
        var nonce = Secret();
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var now = Now;
            await db.Set<TelegramPair>().Where(p => p.LinkedAt == null && p.ExpiresAt <= now)
                .ExecuteDeleteAsync(token);
            var pair = await LockPair(session.UserId, token);
            if (pair?.LinkedAt != null) throw Unavailable;
            if (pair == null)
            {
                pair = new TelegramPair { UserId = session.UserId };
                db.Add(pair);
            }
            pair.BotId = ConfiguredBot;
            pair.SessionId = session.Id;
            pair.Subject = null;
            pair.StartDigest = Digest(nonce);
            pair.AnswerDigest = null;
            pair.ExpiresAt = now.AddMinutes(5);
            pair.Attempts = 0;
        }, ct);
        return nonce;
    }

    public async Task<string?> Claim(string nonce, long subject, CancellationToken ct)
    {
        if (nonce.Length != 43 || subject <= 0) return null;
        string? code = null;
        await transaction.Execute(async token =>
        {
            var digest = Digest(nonce);
            var pair = await db.Set<TelegramPair>().FromSql(
                $"SELECT * FROM access.telegram_pair WHERE start_digest={digest} FOR UPDATE").SingleOrDefaultAsync(token);
            if (pair == null || pair.ExpiresAt <= Now || pair.Subject != null || !MatchesBot(pair)) return;
            code = RandomNumberGenerator.GetInt32(100_000_000).ToString("D8");
            pair.Subject = subject;
            pair.AnswerDigest = Digest(digest + code);
        }, ct);
        return code;
    }

    public Task Confirm(Credential credential, TelegramProof proof, CancellationToken ct) =>
        ChangeLink(credential, proof.Subject, proof.Password, proof.Code, ct);

    public Task Disconnect(Credential credential, TelegramDisconnect input, CancellationToken ct) =>
        ChangeLink(credential, input.Subject, input.Password, null, ct);

    private async Task ChangeLink(Credential credential, string subject, string password, string? code, CancellationToken ct)
    {
        if (password.Length is < 15 or > 128 || code != null && (code.Length != 8 || !code.All(char.IsAsciiDigit)))
            throw ApiFault.Invalid;
        var ok = false;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var pair = await LockPair(session.UserId, token);
            if (pair?.Subject == null || pair.Subject.ToString() != subject) throw Unavailable;
            if (code != null)
            {
                if (pair.LinkedAt != null || pair.SessionId != session.Id || pair.ExpiresAt <= Now ||
                    pair.Attempts >= 5) throw Unavailable;
                pair.Attempts++;
                if (pair.AnswerDigest != Digest(pair.StartDigest + code)) return;
            }
            else if (pair.LinkedAt == null) throw Unavailable;

            var owner = db.Users.Local.Single(u => u.Id == session.UserId);
            if (!(owner.EmailConfirmed || UsernameOnly(owner)) || owner.PasswordHash == null) throw Unavailable;
            if (!await ProvePassword(owner, password)) return;
            await TrySubjectLock(db, pair.Subject.Value, token);
            if (code == null)
            {
                if (pair.MiniId is Guid mini) fence.Prepare(db.Users.Local.Single(u => u.Id == session.UserId),
                    "revoke", Now, mini);
                await db.Set<TelegramRegistration>().Where(r => r.UserId == session.UserId &&
                    r.Subject == pair.Subject).ExecuteDeleteAsync(token);
                await DropVoice(session.UserId, token);
                db.Remove(pair);
            }
            else
            {
                if (!MatchesBot(pair) || await db.Set<TelegramRegistration>().AnyAsync(r =>
                    r.Subject == pair.Subject && r.UserId != null && r.UserId != session.UserId ||
                    r.UserId == session.UserId && r.Subject != pair.Subject, token)) throw Unavailable;
                var registration = await db.Set<TelegramRegistration>().FindAsync([pair.Subject.Value], token);
                if (registration != null && registration.UserId == null) db.Remove(registration);
                if (registration?.UserId != null && registration.BotId != LegacyBot &&
                    registration.BotId != pair.BotId) throw Unavailable;
                if (await db.Set<TelegramPair>().AnyAsync(p => p.LinkedAt != null && p.Subject == pair.Subject, token))
                    throw Unavailable;
                if (registration?.UserId != null) registration.BotId = pair.BotId ?? LegacyBot;
                pair.LinkedAt = Now;
                pair.SessionId = null;
                pair.StartDigest = pair.AnswerDigest = null;
            }
            ok = true;
        }, ct);
        if (!ok) throw ApiFault.Forbidden;
    }
}
