using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Hamrah.Access;

internal sealed partial class Accounts(AccessDb db, UserManager<AppUser> users, IVerificationMail mail,
    IAccessCommands access, ISyncCommands sync, ICommandTransaction transaction, TimeProvider clock,
    IOptions<SessionLimits> settings) : IAccounts
{
    private readonly SessionLimits limits = settings.Value;
    private DateTimeOffset Now => clock.GetUtcNow();
    private static string Secret() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    private static byte[] Hash(string text) => SHA256.HashData(Encoding.UTF8.GetBytes(text));
    private static string Digest(string text) => Convert.ToHexString(Hash(text));

    private string Normalize(string email, string purpose)
    {
        if (purpose is not ("register" or "recover") || email is not { Length: >= 3 and <= 254 }
            || !MailAddress.TryCreate(email, out var address) || address.Address != email
            || !email.Contains('.') || email.Any(char.IsWhiteSpace)) throw ApiFault.Invalid;
        return users.NormalizeEmail(email)!;
    }

    private static string Binding(string email, string purpose, string code, AppUser? user) =>
        Digest($"{purpose}\n{email}\n{code}\n{user?.SecurityStamp}");

    public async Task Request(EmailRequest input, CancellationToken ct)
    {
        var normalized = Normalize(input.Email, input.Purpose);
        var code = Secret();
        var destination = input.Email;
        await transaction.Execute(async token =>
        {
            var user = await users.FindByEmailAsync(normalized);
            if (user?.Email != null) destination = user.Email;
            db.Add(new Challenge(Guid.CreateVersion7(), input.Purpose, Binding(normalized, input.Purpose, code, user),
                Now.AddMinutes(15)));
            await db.Set<Challenge>().Where(x => x.ExpiresAt < Now).ExecuteDeleteAsync(token);
        }, ct);
        // Deliver the same response and mail shape even for an ineligible address.
        await mail.Send(destination, input.Purpose, code, ct);
    }

    public Task Complete(EmailCompletion input, CancellationToken ct)
    {
        var normalized = Normalize(input.Email, input.Purpose);
        if (input.Code is not { Length: 43 } || input.Password is not { Length: >= 15 and <= 128 })
            throw ApiFault.Invalid;
        return transaction.Execute(async token =>
        {
            await db.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({normalized}, 0))", token);
            var user = await LockUser(normalized, token);
            var digest = Binding(normalized, input.Purpose, input.Code, user);
            var now = Now;
            var count = await db.Set<Challenge>().Where(c => c.BindingDigest == digest && c.Purpose == input.Purpose
                && c.UsedAt == null && c.ExpiresAt > now).ExecuteUpdateAsync(s => s.SetProperty(c => c.UsedAt, now), token);
            if (count != 1) throw ApiFault.Unauthorized;

            if (input.Purpose == "register")
            {
                if (user != null) throw ApiFault.Unauthorized;
                var id = Guid.CreateVersion7();
                user = new AppUser { Id = id, UserName = id.ToString(), Email = input.Email,
                    EmailConfirmed = true, CreatedAt = now };
                if (!(await users.CreateAsync(user, input.Password)).Succeeded) throw ApiFault.Invalid;
                var space = new NewWorkspace(Guid.CreateVersion7(), id, "Personal", "fa-IR", now);
                await access.AddPersonalSpace(space, token);
                sync.Start(space, Guid.CreateVersion7());
                return;
            }

            if (user is not { State: "active", ClosedAt: null, EmailConfirmed: true, TwoFactorEnabled: false,
                PasswordHash: not null }) throw ApiFault.Unauthorized;
            user.AccessFailedCount = 0;
            user.LockoutEnd = null;
            if (!(await users.RemovePasswordAsync(user)).Succeeded ||
                !(await users.AddPasswordAsync(user, input.Password)).Succeeded) throw ApiFault.Invalid;
            await db.Set<Session>().Where(s => s.UserId == user.Id && s.RevokedAt == null)
                .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, now), token);
        }, ct);
    }

    private Task<AppUser?> LockUser(string normalized, CancellationToken ct) => db.Users.FromSql(
        $"SELECT * FROM access.app_user WHERE normalized_email = {normalized} FOR UPDATE").SingleOrDefaultAsync(ct);

    private static readonly PasswordHasher<AppUser> DummyHasher = new();
    private static readonly string DummyHash = DummyHasher.HashPassword(new(), Secret());

    public async Task<Issued> Login(SignIn input, CancellationToken ct)
    {
        var normalized = Normalize(input.Email, "register");
        if (input.Channel is not ("web" or "android") || input.Password is not { Length: >= 15 and <= 128 })
            throw ApiFault.Invalid;
        Issued? result = null;
        await transaction.Execute(async token =>
        {
            var user = await LockUser(normalized, token);
            if (user is not { State: "active", ClosedAt: null, EmailConfirmed: true, TwoFactorEnabled: false,
                PasswordHash: not null } || await users.IsLockedOutAsync(user))
            {
                DummyHasher.VerifyHashedPassword(new(), DummyHash, input.Password);
                return;
            }
            if (!await users.CheckPasswordAsync(user, input.Password))
            {
                await users.AccessFailedAsync(user);
                return; // Commit the failed-attempt counter.
            }
            if (!(await users.ResetAccessFailedCountAsync(user)).Succeeded) throw ApiFault.Unauthorized;
            var now = Now;
            var device = new Device(Guid.CreateVersion7(), user.Id, input.Channel, input.Channel, now, null, now);
            db.Add(device);
            var expires = input.Channel == "web" ? now.AddHours(limits.WebHours) : now.AddDays(limits.AndroidDays);
            var session = new Session(Guid.CreateVersion7(), user.Id, device.Id, input.Channel,
                Hash(user.SecurityStamp!), now, expires, null);
            db.Add(session);
            result = await Issue(session, token);
        }, ct);
        return result ?? throw ApiFault.Unauthorized;
    }
}
