using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

// Codes and attempt markers live in auth_challenge, so the previous server version keeps working
// against the same schema and its account erasure already removes them.
internal sealed partial class Accounts : IAccountRecovery
{
    private const string CodePurpose = "recovery-code";
    private const string AttemptPurpose = "recovery-attempt";
    private const int AttemptLimit = 10;
    private static readonly TimeSpan AttemptWindow = TimeSpan.FromMinutes(15);

    // No 0/O, 1/I/L or U/V pairs. 28 of 30 symbols give 137 bits, so a plain digest is enough at rest.
    private const string CodeAlphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
    private const int CodeLength = 28;

    private static bool ValidPassword(string? password) => password is { Length: >= 15 and <= 128 };

    private static string CodeDigest(Guid owner, string code) => Digest($"{CodePurpose}\n{owner}\n{code}");

    // Accept what people type or paste: any case, spaces, dashes, Persian digits and invisible direction marks.
    private static string? NormalizeCode(string? typed)
    {
        if (typed is not { Length: <= 100 }) return null;
        var code = new StringBuilder(CodeLength);
        foreach (var c in typed)
        {
            if (char.IsWhiteSpace(c) ||
                char.GetUnicodeCategory(c) is UnicodeCategory.DashPunctuation or UnicodeCategory.Format) continue;
            var digit = CharUnicodeInfo.GetDecimalDigitValue(c);
            var symbol = digit < 0 ? char.ToUpperInvariant(c) : (char)('0' + digit);
            if (!CodeAlphabet.Contains(symbol)) return null;
            code.Append(symbol);
        }
        return code.Length == CodeLength ? code.ToString() : null;
    }

    // A version 7 identifier starts with its creation time in Unix milliseconds.
    private static DateTimeOffset CreatedAt(Guid id) => DateTimeOffset.FromUnixTimeMilliseconds(
        BinaryPrimitives.ReadInt64BigEndian(id.ToByteArray(bigEndian: true)) >> 16);

    private IQueryable<Challenge> Codes(Guid owner) =>
        db.Set<Challenge>().Where(c => c.OwnerId == owner && c.Purpose == CodePurpose);

    // Requires a live session and the current password. A wrong password counts toward the sign-in lockout.
    // Never answer 401 or 403 here: first-party clients treat those as a lost session and discard it.
    private async Task WithPassword(Credential credential, string password,
        Func<AppUser, Session, CancellationToken, Task> action, CancellationToken ct)
    {
        var proven = false;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token); // Locks the principal before any session.
            var user = db.Users.Local.Single(u => u.Id == session.UserId);
            if (await users.IsLockedOutAsync(user)) throw new ApiFault(429, "password.locked");
            if (!await ProvePassword(user, password)) return; // Commit the failed attempt.
            await action(user, session, token);
            proven = true;
        }, ct);
        if (!proven) throw new ApiFault(422, "password.incorrect");
    }

    // Both Identity calls rotate the security stamp.
    private async Task ReplacePassword(AppUser user, string password)
    {
        if (!(await users.RemovePasswordAsync(user)).Succeeded ||
            !(await users.AddPasswordAsync(user, password)).Succeeded) throw ApiFault.Invalid;
    }

    private async Task EndSessions(Guid owner, Guid? except, DateTimeOffset now, CancellationToken ct)
    {
        var ended = db.Set<Session>().Where(s => s.UserId == owner && s.Id != except);
        await db.Set<Grant>().Where(g => g.UsedAt == null && ended.Any(s => s.Id == g.SessionId))
            .ExecuteUpdateAsync(set => set.SetProperty(g => g.UsedAt, now), ct);
        // An unanswered rotation dies with its session.
        await ended.Where(s => s.RevokedAt == null).ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, now)
            .SetProperty(s => s.RetryDigest, (string?)null).SetProperty(s => s.RetryUntil, (DateTimeOffset?)null), ct);
    }

    public Task ChangePassword(Credential credential, PasswordChange input, CancellationToken ct)
    {
        if (!ValidPassword(input.CurrentPassword) || !ValidPassword(input.NewPassword) ||
            input.CurrentPassword == input.NewPassword) throw ApiFault.Invalid;
        return WithPassword(credential, input.CurrentPassword, async (user, session, token) =>
        {
            var now = Now;
            fence.Prepare(user, "revoke", now);
            await ReplacePassword(user, input.NewPassword);
            await EndSessions(user.Id, session.Id, now, token);
            db.Entry(session).Property(s => s.StampDigest).CurrentValue = Hash(user.SecurityStamp!);
        }, ct);
    }

    public async Task<RecoveryCodeStatus> RecoveryStatus(Credential credential, CancellationToken ct)
    {
        RecoveryCodeStatus? status = null;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token);
            var supported = UsernameOnly(db.Users.Local.Single(u => u.Id == session.UserId));
            var id = supported ? await Codes(session.UserId).Select(c => c.Id).SingleOrDefaultAsync(token) : default;
            status = new(supported, id == default ? null : CreatedAt(id));
        }, ct);
        return status!;
    }

    public async Task<RecoveryCode> CreateRecoveryCode(Credential credential, RecoveryCodeRequest input,
        CancellationToken ct)
    {
        if (!ValidPassword(input.Password)) throw ApiFault.Invalid;
        RecoveryCode? result = null;
        await WithPassword(credential, input.Password, async (user, _, token) =>
        {
            if (!UsernameOnly(user)) throw new ApiFault(409, "recovery.unsupported");
            var code = RandomNumberGenerator.GetString(CodeAlphabet, CodeLength);
            var now = Now;
            await Codes(user.Id).ExecuteDeleteAsync(token);
            // The code is meant to be kept on paper and has no practical expiry. The column is required.
            var row = new Challenge(Guid.CreateVersion7(now), CodePurpose, CodeDigest(user.Id, code),
                now.AddYears(100)) { OwnerId = user.Id };
            db.Add(row);
            result = new(string.Join('-', code.Chunk(4).Select(part => new string(part))), CreatedAt(row.Id));
        }, ct);
        return result!;
    }

    // Counted by typed name, known or not, so the limit reveals nothing and never touches the sign-in lockout.
    private async Task CountRecoveryAttempt(string name, DateTimeOffset now, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({name}, 0))", ct);
        // Attempts for different names run together. Skip rows another cleanup already holds.
        await db.Database.ExecuteSqlAsync($"""
            DELETE FROM access.auth_challenge WHERE id IN (SELECT id FROM access.auth_challenge
                WHERE expires_at < {now} ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)
            """, ct);
        var window = now.UtcTicks / AttemptWindow.Ticks;
        var slots = Enumerable.Range(0, AttemptLimit)
            .Select(slot => Digest($"{AttemptPurpose}\n{name}\n{window}\n{slot}")).ToArray();
        var used = await db.Set<Challenge>().CountAsync(c => slots.Contains(c.BindingDigest), ct);
        if (used >= slots.Length) throw new ApiFault(429, "access.rate_limited");
        db.Add(new Challenge(Guid.CreateVersion7(now), AttemptPurpose, slots[used],
            new DateTimeOffset((window + 1) * AttemptWindow.Ticks, TimeSpan.Zero)));
    }

    public async Task Recover(PasswordRecovery input, CancellationToken ct)
    {
        if (!ValidUsername(input.Username) || !ValidPassword(input.NewPassword) ||
            NormalizeCode(input.Code) is not { } code) throw ApiFault.Invalid;
        var name = users.NormalizeName(input.Username)!;
        var recovered = false;
        await transaction.Execute(async token =>
        {
            var now = Now;
            await CountRecoveryAttempt(name, now, token);
            var user = await db.Users.FromSql(
                $"SELECT * FROM access.app_user WHERE normalized_user_name = {name} FOR UPDATE")
                .SingleOrDefaultAsync(token);
            // An unknown name, a missing code, a wrong code and a used code all run this same statement.
            var digest = CodeDigest(user?.Id ?? Guid.Empty, code);
            if (await db.Set<Challenge>().Where(c => c.BindingDigest == digest && c.Purpose == CodePurpose
                && c.ExpiresAt > now).ExecuteDeleteAsync(token) != 1) return; // Commit the counted attempt.
            // The caller holds the right code. A refusal below rolls back and leaves it usable.
            if (user is not { State: "active", ClosedAt: null, TwoFactorEnabled: false, PasswordHash: not null }
                || !UsernameOnly(user)) throw ApiFault.Unauthorized;
            fence.Prepare(user, "revoke", now); // Checks the closure evidence first.
            user.AccessFailedCount = 0;
            user.LockoutEnd = null;
            await ReplacePassword(user, input.NewPassword);
            await EndSessions(user.Id, null, now, token);
            recovered = true;
        }, ct);
        if (!recovered) throw ApiFault.Unauthorized;
    }
}
