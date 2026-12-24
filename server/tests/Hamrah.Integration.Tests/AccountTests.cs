using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed class Mailbox : IVerificationMail
    {
        public string Code { get; private set; } = "";
        public Task Send(string address, string purpose, string code, CancellationToken ct)
        {
            Code = code;
            return Task.CompletedTask;
        }
    }

    private readonly Mailbox mail = new();
    private readonly string address = $"{Guid.NewGuid():N}@example.invalid";
    private readonly string password = Guid.NewGuid().ToString();

    private async Task<T> Call<T>(Func<IAccounts, Task<T>> action)
    {
        await using var scope = root.CreateAsyncScope();
        return await action(scope.ServiceProvider.GetRequiredService<IAccounts>());
    }

    private Task Run(Func<IAccounts, Task> action) => Call(async accounts => { await action(accounts); return true; });

    private async Task Register()
    {
        await Run(a => a.Request(new(address, "register"), default));
        await Run(a => a.Complete(new(address, "register", mail.Code, password), default));
    }

    private Task<Issued> Login(string channel = "android") =>
        Call(a => a.Login(new(address, password, channel), default));

    private Task<Actor> Check(Issued issued) =>
        Call(a => a.Check(new(issued.Actor.Channel, issued.AccessToken), default));

    [Fact]
    public async Task VerifiedOwnerAndPasswordResetInvalidateOldProofs()
    {
        await Run(a => a.Request(new(address, "register"), default));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() =>
            Run(a => a.Complete(new(address, "recover", mail.Code, password), default)));
        await Run(a => a.Complete(new(address, "register", mail.Code, password), default));
        await Assert.ThrowsAsync<ApiFault>(() =>
            Run(a => a.Complete(new(address, "register", mail.Code, password), default)));
        var web = await Login("web");
        Assert.Null(web.RefreshToken);
        var workspace = Assert.Single((await Check(web)).WorkspaceIds);
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", workspace));
        var phone = await Login();
        await Run(a => a.Request(new(address, "recover"), default));
        var reset = new EmailCompletion(address, "recover", mail.Code, Guid.NewGuid().ToString());
        await Run(a => a.Complete(reset, default));
        await Assert.ThrowsAsync<ApiFault>(() => Run(a => a.Complete(reset, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => Check(web));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(phone.RefreshToken!, default)));
        var next = await Call(a => a.Login(new(address, reset.Password, "web"), default));
        Assert.Equal(web.Actor.UserId, next.Actor.UserId);
    }

    [Fact]
    public async Task RefreshRotationAndReplayRevokeOnlyOneFamily()
    {
        await Register();
        var original = await Login();
        var other = await Login();
        var next = await Call(a => a.Rotate(original.RefreshToken!, default));
        await Assert.ThrowsAsync<ApiFault>(() => Check(original));
        await Check(next);
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(original.RefreshToken!, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Check(next));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(next.RefreshToken!, default)));
        await Check(other);
    }

    private Task<Issued> Rotate(Issued from, Guid? attempt = null) =>
        Call(a => a.Rotate(from.RefreshToken!, default, attempt));

    private static async Task Denied(Func<Task> action) =>
        Assert.Equal(401, (await Assert.ThrowsAsync<ApiFault>(action)).Status);

    private async Task<bool> Revoked(Issued issued) => (bool)(await Sql(
        "SELECT revoked_at IS NOT NULL FROM access.auth_session WHERE id=$1", issued.Actor.SessionId))!;

    [Fact]
    public async Task LostRefreshReplyRepeatsForTheSameAttemptUntilTheNewPairIsUsed()
    {
        await Register();
        var original = await Login();
        var attempt = Guid.NewGuid();
        var lost = await Rotate(original, attempt);
        var next = await Rotate(original, attempt);
        Assert.Equal(original.Actor.SessionId, next.Actor.SessionId);
        Assert.NotEqual(lost.RefreshToken, next.RefreshToken);
        // Only the last answer is live. The undelivered pair never works beside it.
        await Denied(() => Check(lost));
        Assert.False(await Revoked(original));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM access.refresh_grant WHERE session_id=$1 AND used_at IS NULL",
            original.Actor.SessionId));
        var stored = (string)(await Sql("SELECT retry_digest FROM access.auth_session WHERE id=$1",
            original.Actor.SessionId))!;
        Assert.Equal(64, stored.Length);
        // First use proves delivery and closes the retry. A later replay is theft.
        await Check(next);
        Assert.Equal(true, await Sql("""
            SELECT retry_digest IS NULL AND retry_until IS NULL FROM access.auth_session WHERE id=$1
            """, original.Actor.SessionId));
        await Denied(() => Rotate(original, attempt));
        Assert.True(await Revoked(original));
        await Denied(() => Check(next));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("different")]
    [InlineData("otherDevice")]
    [InlineData("expired")]
    [InlineData("undelivered")]
    [InlineData("rotatedAgain")]
    [InlineData("olderHost")]
    public async Task EveryOtherReuseOfARotatedGrantRevokesOnlyThatFamily(string reuse)
    {
        await Register();
        var original = await Login();
        var other = await Login();
        var (attempt, foreign) = (Guid.NewGuid(), Guid.NewGuid());
        var next = await Rotate(original, attempt);
        other = await Rotate(other, foreign);
        var id = original.Actor.SessionId;
        switch (reuse)
        {
            case "missing": await Denied(() => Rotate(original)); break;
            case "different": await Denied(() => Rotate(original, Guid.NewGuid())); break;
            case "otherDevice": await Denied(() => Rotate(original, foreign)); break;
            case "expired":
                await Sql("UPDATE access.auth_session SET retry_until=now() WHERE id=$1", id);
                await Denied(() => Rotate(original, attempt));
                break;
            case "undelivered":
                await Rotate(original, attempt);
                await Denied(() => Rotate(next, Guid.NewGuid()));
                break;
            case "rotatedAgain":
                await Rotate(next, Guid.NewGuid());
                await Denied(() => Rotate(original, attempt));
                break;
            case "olderHost":
                // A host without this rule rotates but leaves the previous retry columns behind.
                var digest = (string)(await Sql("SELECT retry_digest FROM access.auth_session WHERE id=$1", id))!;
                next = await Rotate(next);
                await Sql("""
                    UPDATE access.auth_session SET retry_digest=$2, retry_until=now()+interval '1 hour' WHERE id=$1
                    """, id, digest);
                await Denied(() => Rotate(original, attempt));
                break;
        }
        Assert.True(await Revoked(original));
        await Denied(() => Rotate(next, attempt));
        await Check(other);
    }

    [Fact]
    public async Task ConcurrentRepeatsLeaveOneLivePairAndConflictingAttemptsRevoke()
    {
        await Register();
        var original = await Login();
        var attempt = Guid.NewGuid();
        var answers = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Rotate(original, attempt)));
        Assert.Equal(4, answers.Select(a => a.RefreshToken).Distinct().Count());
        Assert.False(await Revoked(original));
        var live = 0;
        foreach (var answer in answers)
            try { await Check(answer); live++; } catch (ApiFault) { }
        Assert.Equal(1, live);

        var contested = await Login();
        var outcomes = await Task.WhenAll(new[] { Guid.NewGuid(), Guid.NewGuid() }.Select(async id =>
        {
            try { await Rotate(contested, id); return true; } catch (ApiFault) { return false; }
        }));
        Assert.Single(outcomes, won => won);
        Assert.True(await Revoked(contested));
    }

    [Fact]
    public async Task RevokedExpiredOrResetSessionsNeverRepeatARotation()
    {
        await Register();
        var phone = await Login();
        var attempt = Guid.NewGuid();
        await Rotate(phone, attempt);
        var web = await Login("web");
        await Run(a => a.Revoke(new("web", web.AccessToken), phone.Actor.DeviceId, default));
        await Denied(() => Rotate(phone, attempt));

        var expired = await Login();
        await Rotate(expired, attempt);
        await Sql("UPDATE access.auth_session SET expires_at=created_at+interval '1 microsecond' WHERE id=$1",
            expired.Actor.SessionId);
        await Denied(() => Rotate(expired, attempt));

        var reset = await Login();
        await Rotate(reset, attempt);
        await Sql("UPDATE access.app_user SET security_stamp='changed' WHERE id=$1", reset.Actor.UserId);
        await Denied(() => Rotate(reset, attempt));
    }

    [Fact]
    public async Task RotationHeaderIsOptionalValidatedAndNeverConsumesAGrantWhenMalformed()
    {
        await Register();
        await using var app = await StartHost();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/auth/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        async Task<(HttpStatusCode Status, string? Refresh)> Send(string token, params string[] attempts)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "refresh")
                { Content = JsonContent.Create(new { refreshToken = token }) };
            foreach (var value in attempts) request.Headers.Add("X-Rotation-Id", value);
            using var response = await http.SendAsync(request);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            return (response.StatusCode, response.IsSuccessStatusCode ? body.GetProperty("refreshToken").GetString() : null);
        }
        var original = (await Login()).RefreshToken!;
        foreach (var invalid in new[] { "short", Guid.Empty.ToString() })
            Assert.Equal(HttpStatusCode.BadRequest, (await Send(original, invalid)).Status);
        var attempt = Guid.NewGuid().ToString();
        Assert.Equal(HttpStatusCode.OK, (await Send(original, attempt)).Status);
        var next = await Send(original, attempt);
        Assert.Equal(HttpStatusCode.OK, next.Status);
        // Earlier clients send no header and keep strict single use.
        var plain = await Send(next.Refresh!);
        Assert.Equal(HttpStatusCode.OK, plain.Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(next.Refresh!)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(plain.Refresh!)).Status);
    }

    [Fact]
    public void RetryWindowIsBoundedAndCanBeDisabled()
    {
        Assert.Equal(24, new SessionLimits().RetryHours);
        Assert.True(new SessionLimits { RetryHours = 0 }.Valid);
        Assert.False(new SessionLimits { RetryHours = -1 }.Valid);
        Assert.False(new SessionLimits { RetryHours = 169 }.Valid);
    }

    [Fact]
    public async Task IdleExpiryDeviceRevocationStampAndLockoutAreEnforced()
    {
        await Register();
        var web = await Login("web");
        var android = await Login();
        var credential = new Credential("web", web.AccessToken);
        Assert.Equal(2, (await Call(a => a.Devices(credential, default))).Length);
        await Run(a => a.Revoke(credential, android.Actor.DeviceId, default));
        await Assert.ThrowsAsync<ApiFault>(() => Check(android));
        await Sql("UPDATE access.auth_session SET idle_until=now() WHERE id=$1", web.Actor.SessionId);
        await Assert.ThrowsAsync<ApiFault>(() => Check(web));
        var next = await Login();
        await Sql("UPDATE access.app_user SET security_stamp='changed' WHERE id=$1", web.Actor.UserId);
        await Assert.ThrowsAsync<ApiFault>(() => Check(next));
        for (var i = 0; i < 5; i++)
            await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Login(new(address, password + "x", "web"), default)));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
    }
}
