using System.Security.Cryptography;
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
                state = new(pair.Subject?.ToString(), pair.LinkedAt != null, pair.TodayEnabledAt != null);
        }, ct);
        return state;
    }

    public async Task SetToday(Credential credential, TelegramConsent consent, CancellationToken ct)
    {
        if (consent.Password.Length is < 15 or > 128) throw ApiFault.Invalid;
        var ok = false;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var pair = await LockPair(session.UserId, token);
            if (pair?.LinkedAt == null || pair.Subject.ToString() != consent.Subject) throw Unavailable;
            if (!await ProvePassword(db.Users.Local.Single(u => u.Id == session.UserId), consent.Password)) return;
            pair.TodayEnabledAt = consent.Enabled ? Now : null;
            ok = true;
        }, ct);
        if (!ok) throw ApiFault.Forbidden;
    }

    public async Task<TelegramOwner?> TakeToday(long subject, long message, long sent, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        var now = Now.ToUnixTimeSeconds();
        if (message <= 0 || sent < now - 120 || sent > now + 5) return null;
        var user = await db.Users.FromSql($"""
            SELECT u.* FROM access.app_user u JOIN access.telegram_pair p ON p.user_id=u.id
            WHERE p.subject={subject} AND p.linked_at IS NOT NULL AND p.today_enabled_at IS NOT NULL
            FOR UPDATE OF u
            """).SingleOrDefaultAsync(ct);
        if (user is not { State: "active", ClosedAt: null }) return null;
        var pair = await LockPair(user.Id, ct);
        if (pair?.Subject != subject || pair.LinkedAt == null || pair.TodayEnabledAt == null ||
            sent <= pair.TodayEnabledAt.Value.ToUnixTimeSeconds() || message <= pair.LastMessageId) return null;
        var members = await db.Set<Membership>().FromSql($"""
            SELECT m.* FROM access.membership m JOIN access.workspace w ON w.id=m.workspace_id
            WHERE m.user_id={user.Id} AND m.state='active' AND m.role='owner'
            AND w.kind='personal' AND w.archived_at IS NULL FOR SHARE OF m,w
            """).Take(2).ToListAsync(ct);
        if (members.Count != 1) return null;
        var member = members[0];
        var space = await db.Set<Workspace>().SingleAsync(w => w.Id == member.WorkspaceId, ct);
        pair.LastMessageId = message;
        return new(space.Id, member.Id, space.TimeZone, space.Locale);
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
            if (pair == null || pair.ExpiresAt <= Now || pair.Subject != null) return;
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

            if (!await ProvePassword(db.Users.Local.Single(u => u.Id == session.UserId), password)) return;
            if (code == null) db.Remove(pair);
            else
            {
                await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({pair.Subject.Value})", token);
                if (await db.Set<TelegramPair>().AnyAsync(p => p.LinkedAt != null && p.Subject == pair.Subject, token))
                    throw Unavailable;
                pair.LinkedAt = Now;
                pair.SessionId = null;
                pair.StartDigest = pair.AnswerDigest = null;
            }
            ok = true;
        }, ct);
        if (!ok) throw ApiFault.Forbidden;
    }
}
