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
                state = new(pair.Subject?.ToString(), pair.LinkedAt != null);
        }, ct);
        return state;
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
