using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts
{
    public Task AttachTelegramLogin(long botId, long subject, long authDate, UsernameRegistration input,
        CancellationToken ct)
    {
        if (botId <= 0 || subject <= 0 || !ValidUsername(input.Username) ||
            input.Password is not { Length: >= 15 and <= 128 }) throw ApiFault.Invalid;
        var normalized = users.NormalizeName(input.Username)!;
        return transaction.Execute(async token =>
        {
            await db.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({normalized}, 0))", token);
            var (user, pair, _) = await MiniOwner(subject, token);
            var now = Now;
            if (pair.BotId != botId || !user.TelegramOrigin || user.Email != null || user.PasswordHash != null ||
                user.TwoFactorEnabled || pair.LinkedAt == null || authDate <= pair.LinkedAt.Value.ToUnixTimeSeconds() ||
                authDate <= pair.MiniAuthDate || authDate > now.ToUnixTimeSeconds() ||
                authDate < now.ToUnixTimeSeconds() - 120) throw ApiFault.Unauthorized;
            if (await db.Users.AnyAsync(u => u.NormalizedUserName == normalized, token)) throw Unavailable;
            var prior = pair.MiniId;
            pair.MiniAuthDate = authDate;
            pair.MiniId = null;
            pair.MiniDigest = pair.MiniStamp = null;
            pair.MiniWorkspace = null;
            pair.MiniExpiresAt = null;
            user.UserName = input.Username;
            if (!(await users.AddPasswordAsync(user, input.Password)).Succeeded) throw ApiFault.Invalid;
            if (prior is Guid mini) fence.Prepare(user, "revoke", now, mini);
            // Do not issue a session. Disconnect still requires ordinary login and fresh password proof.
        }, ct);
    }
}
