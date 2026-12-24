using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts : IAccountSuspension
{
    private const string UndoPurpose = "cancel-closure";

    private static void ValidateProof(string password, string code)
    {
        if (password is not { Length: >= 15 and <= 128 } || code is not { Length: 43 }
            || !code.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')) throw ApiFault.Invalid;
    }

    private async Task<bool> ProvePassword(AppUser user, string password)
    {
        if (user.TwoFactorEnabled || user.PasswordHash == null || await users.IsLockedOutAsync(user))
            throw ApiFault.Unauthorized;
        if (!await users.CheckPasswordAsync(user, password))
        {
            await users.AccessFailedAsync(user);
            return false; // Commit the failed attempt before responding.
        }
        if (!(await users.ResetAccessFailedCountAsync(user)).Succeeded) throw ApiFault.Unauthorized;
        return true;
    }

    public async Task Suspend(Credential credential, CloseAccount input, CancellationToken ct)
    {
        ValidateProof(input.Password, input.Code);
        if (!input.Confirm) throw ApiFault.Invalid;
        var suspended = false;
        await transaction.Execute(async token =>
        {
            var session = await Verify(credential, token); // Locks the principal before any session.
            var user = db.Users.Local.Single(u => u.Id == session.UserId);
            if (!await ProvePassword(user, input.Password)) return;
            var now = Now;
            await ReserveSubject(db, user.Id, now, token);
            fence.Prepare(user, "close", now);
            await db.Set<TelegramPair>().Where(p => p.UserId == user.Id).ExecuteDeleteAsync(token);
            await db.Set<TelegramVoice>().Where(v => v.UserId == user.Id).ExecuteDeleteAsync(token);
            await db.Set<Grant>().Where(g => g.UsedAt == null &&
                    db.Set<Session>().Any(s => s.Id == g.SessionId && s.UserId == user.Id))
                .ExecuteUpdateAsync(set => set.SetProperty(g => g.UsedAt, now), token);
            user.State = "closing";
            user.ClosedAt = now;
            if (!(await users.UpdateSecurityStampAsync(user)).Succeeded) throw ApiFault.Unauthorized;
            var digest = Binding(UndoPurpose, user.Id.ToString(), input.Code, user);
            db.Add(new Challenge(Guid.CreateVersion7(), UndoPurpose, digest, now.AddDays(30)) { OwnerId = user.Id });
            await db.Set<Session>().Where(s => s.UserId == user.Id && s.RevokedAt == null)
                .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, now), token);
            suspended = true;
        }, ct);
        if (!suspended) throw ApiFault.Unauthorized;
    }

    public async Task Cancel(CancelClosure input, CancellationToken ct)
    {
        ValidateProof(input.Password, input.Code);
        if ((input.Username == null) == (input.Email == null)) throw ApiFault.Invalid;
        if (input.Username != null && !ValidUsername(input.Username)) throw ApiFault.Invalid;
        var cancelled = false;
        await transaction.Execute(async token =>
        {
            var user = input.Username == null
                ? await LockUser(Normalize(input.Email!, "recover"), token)
                : await db.Users.FromSql(
                    $"SELECT * FROM access.app_user WHERE normalized_user_name = {users.NormalizeName(input.Username)} FOR UPDATE")
                    .SingleOrDefaultAsync(token);
            if (user is not { State: "closing", ClosedAt: { } since } || since.AddDays(30) <= Now
                || !(input.Username == null ? user.EmailConfirmed : UsernameOnly(user))) throw ApiFault.Unauthorized;
            fence.Check(user);
            var digest = Binding(UndoPurpose, user.Id.ToString(), input.Code, user);
            var undo = db.Set<Challenge>().Where(c => c.BindingDigest == digest && c.Purpose == UndoPurpose
                && c.UsedAt == null);
            if (!await undo.AnyAsync(c => c.ExpiresAt > Now, token)) throw ApiFault.Unauthorized;
            if (!await ProvePassword(user, input.Password)) return;
            var now = Now;
            if (since.AddDays(30) <= now || await undo.Where(c => c.ExpiresAt > now)
                .ExecuteUpdateAsync(set => set.SetProperty(c => c.UsedAt, now), token) != 1)
                throw ApiFault.Unauthorized;
            fence.Prepare(user, "cancel", now);
            user.State = "active";
            user.ClosedAt = null;
            if (!(await users.UpdateSecurityStampAsync(user)).Succeeded) throw ApiFault.Unauthorized;
            cancelled = true;
        }, ct);
        if (!cancelled) throw ApiFault.Unauthorized;
    }
}
