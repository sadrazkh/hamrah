using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private readonly string owner = "Owner_" + Guid.NewGuid().ToString("N")[..20];
    private readonly string changed = Guid.NewGuid().ToString();

    private async Task<T> Recovery<T>(Func<IAccountRecovery, Task<T>> action)
    {
        await using var scope = root.CreateAsyncScope();
        return await action(scope.ServiceProvider.GetRequiredService<IAccountRecovery>());
    }

    private Task Recovery(Func<IAccountRecovery, Task> action) =>
        Recovery(async recovery => { await action(recovery); return true; });

    private static Credential Proof(Issued issued) => new(issued.Actor.Channel, issued.AccessToken);

    private Task<Issued> OwnerLogin(string secret, string channel = "android") =>
        Call(a => a.Login(new(null, secret, channel, owner), default));

    private async Task<Issued> StartOwner(string channel = "android")
    {
        await Run(a => a.Register(new(owner, password), default));
        return await OwnerLogin(password, channel);
    }

    private Task<RecoveryCode> NewCode(Issued issued, string? secret = null) =>
        Recovery(r => r.CreateRecoveryCode(Proof(issued), new(secret ?? password), default));

    private Task Change(Issued issued, string current, string next) =>
        Recovery(r => r.ChangePassword(Proof(issued), new(current, next), default));

    private Task Recover(string code, string? name = null, string? next = null) =>
        Recovery(r => r.Recover(new(name ?? owner, code, next ?? changed), default));

    private static async Task Refused(int status, string code, Func<Task> action)
    {
        var fault = await Assert.ThrowsAsync<ApiFault>(action);
        Assert.Equal((status, code), (fault.Status, fault.Code));
    }

    // A well-formed code that the server never issued.
    private const string WrongCode = "2222-3333-4444-5555-6666-7777-8888";

    [Theory]
    [InlineData(true, "android")]
    [InlineData(true, "web")]
    [InlineData(false, "android")]
    [InlineData(false, "web")]
    public async Task ChangingThePasswordKeepsOnlyTheCurrentSession(bool byName, string channel)
    {
        Task<Issued> SignInWith(string secret, string kind) => Call(a =>
            a.Login(byName ? new(null, secret, kind, owner) : new(address, secret, kind), default));
        if (byName) await Run(a => a.Register(new(owner, password), default));
        else await Register();
        var current = await SignInWith(password, channel);
        var phone = await SignInWith(password, "android");
        var browser = await SignInWith(password, "web");

        await Refused(422, "password.incorrect", () => Change(current, password + "x", changed));
        foreach (var session in new[] { current, phone, browser }) await Check(session);

        await Change(current, password, changed);
        await Check(current);
        Assert.Equal("revoke", journal.Latest(current.Actor.UserId)!.Event);
        await Denied(() => Check(phone));
        await Denied(() => Check(browser));
        await Denied(() => Call(a => a.Rotate(phone.RefreshToken!, default)));
        Assert.Equal(0L, await Sql("""
            SELECT count(*) FROM access.refresh_grant g JOIN access.auth_session s ON s.id=g.session_id
            WHERE s.user_id=$1 AND s.id<>$2 AND (g.used_at IS NULL OR s.revoked_at IS NULL)
            """, current.Actor.UserId, current.Actor.SessionId));
        if (channel == "android")
        {
            var next = await Call(a => a.Rotate(current.RefreshToken!, default));
            Assert.Equal(current.Actor.SessionId, next.Actor.SessionId);
            await Check(next);
        }
        await Denied(() => SignInWith(password, "web"));
        Assert.Equal(current.Actor.WorkspaceIds, (await SignInWith(changed, "web")).Actor.WorkspaceIds);
    }

    [Fact]
    public async Task WrongCurrentPasswordsShareTheSignInLockout()
    {
        var session = await StartOwner();
        for (var i = 0; i < 2; i++)
            await Refused(422, "password.incorrect", () => NewCode(session, password + "x"));
        for (var i = 0; i < 3; i++)
            await Refused(422, "password.incorrect", () => Change(session, password + "x", changed));
        // A correct password gets the same answer as a wrong one while the account is locked.
        foreach (var attempt in new[] { password, password + "x" })
        {
            await Refused(429, "password.locked", () => Change(session, attempt, changed));
            await Refused(429, "password.locked", () => NewCode(session, attempt));
        }
        await Denied(() => OwnerLogin(password));
        await Check(session);
        await Sql("UPDATE access.app_user SET lockout_end=now()-interval '1 second' WHERE id=$1", session.Actor.UserId);
        await Change(session, password, changed);
        await OwnerLogin(changed);
    }

    [Theory]
    [InlineData("change")]
    [InlineData("recover")]
    [InlineData("email")]
    [InlineData("revoke")]
    public async Task EndingASessionAlsoEndsItsUnansweredRotation(string how)
    {
        var byName = how != "email";
        if (!byName) await Register();
        // The current device lost a refresh reply as well, but has since used its new pair.
        var original = byName ? await StartOwner() : await Login();
        var (attempt, own) = (Guid.NewGuid(), Guid.NewGuid());
        var phone = byName ? await OwnerLogin(password) : await Login();
        await Rotate(phone, attempt);
        var current = await Rotate(original, own);
        switch (how)
        {
            case "change":
                await Change(current, password, changed);
                await Check(current);
                break;
            case "recover":
                await Recover((await NewCode(current)).Code);
                break;
            case "email":
                await Run(a => a.Request(new(address, "recover"), default));
                await Run(a => a.Complete(new(address, "recover", mail.Code, changed), default));
                break;
            case "revoke":
                await Run(a => a.Revoke(Proof(current), phone.Actor.DeviceId, default));
                break;
        }
        await Denied(() => Rotate(phone, attempt));
        Assert.True(await Revoked(phone));
        if (how is "change" or "recover")
            Assert.Equal(0L, await Sql("""
                SELECT count(*) FROM access.auth_session
                WHERE user_id=$1 AND (retry_digest IS NOT NULL OR retry_until IS NOT NULL)
                """, phone.Actor.UserId));
        // The kept session stays, but its earlier unanswered rotation can no longer be repeated.
        await Denied(() => Rotate(original, own));
    }

    [Fact]
    public async Task ConcurrentPasswordChangesLeaveOneWinnerAndOneSession()
    {
        var sessions = new[] { await StartOwner(), await OwnerLogin(password) };
        var secrets = new[] { changed, Guid.NewGuid().ToString() };
        var results = await Task.WhenAll(sessions.Select((s, i) =>
            Record.ExceptionAsync(() => Change(s, password, secrets[i]))));
        var winner = Assert.Single(new[] { 0, 1 }, i => results[i] == null);
        Assert.Equal(401, Assert.IsType<ApiFault>(results[1 - winner]).Status);
        await Check(sessions[winner]);
        await Denied(() => Check(sessions[1 - winner]));
        await OwnerLogin(secrets[winner]);
        await Denied(() => OwnerLogin(secrets[1 - winner]));
    }

    [Fact]
    public async Task RecoveryCodeIsShownOnceStoredAsDigestAndReplaced()
    {
        var session = await StartOwner();
        Task<RecoveryCodeStatus> Status() => Recovery(r => r.RecoveryStatus(Proof(session), default));
        Assert.Equal(new RecoveryCodeStatus(true, null), await Status());

        var first = await NewCode(session);
        Assert.Matches("^([2-9A-HJKMNP-TV-Z]{4}-){6}[2-9A-HJKMNP-TV-Z]{4}$", first.Code);
        Assert.InRange(first.CreatedAt, DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.Equal(first.CreatedAt, (await Status()).CreatedAt);
        foreach (var form in new[] { first.Code, first.Code.Replace("-", "") })
            Assert.Equal(0L, await Sql("""
                SELECT count(*) FROM access.auth_challenge c WHERE owner_id=$1 AND c::text ILIKE '%'||$2||'%'
                """, session.Actor.UserId, form));

        var second = await NewCode(session);
        Assert.NotEqual(first.Code, second.Code);
        Assert.Equal(second.CreatedAt, (await Status()).CreatedAt);
        Assert.Equal(1L, await Sql("SELECT count(*) FROM access.auth_challenge WHERE owner_id=$1", session.Actor.UserId));
        await Denied(() => Recover(first.Code));

        // A password change must not silently invalidate the code the owner wrote down.
        await Change(session, password, changed);
        Assert.Equal(second.CreatedAt, (await Status()).CreatedAt);
        await Recover(second.Code, next: password);
        var after = await OwnerLogin(password);
        Assert.Equal(new RecoveryCodeStatus(true, null), await Recovery(r => r.RecoveryStatus(Proof(after), default)));
    }

    [Fact]
    public async Task VerifiedEmailOwnersKeepEmailRecoveryInsteadOfACode()
    {
        await Register();
        var session = await Login();
        Assert.Equal(new RecoveryCodeStatus(false, null), await Recovery(r => r.RecoveryStatus(Proof(session), default)));
        await Refused(409, "recovery.unsupported", () => NewCode(session));
    }

    [Theory]
    [InlineData("lower")]
    [InlineData("spaces")]
    [InlineData("persian")]
    public async Task RecoveryAcceptsHandTypedCodesAndEndsEverySession(string style)
    {
        var phone = await StartOwner();
        var browser = await OwnerLogin(password, "web");
        var code = (await NewCode(phone)).Code;
        for (var i = 0; i < 5; i++) await Denied(() => OwnerLogin(password + "x"));
        await Denied(() => OwnerLogin(password));

        var typed = style switch
        {
            "lower" => code.Replace("-", "").ToLowerInvariant(),
            "spaces" => "\u2066 " + code.Replace("-", " \u2013 ") + "\u00a0\u2069",
            _ => string.Concat(code.Select(c => char.IsAsciiDigit(c) ? (char)('\u06f0' + (c - '0')) : c))
        };
        await Recover(typed, owner.ToUpperInvariant());

        await Denied(() => Check(phone));
        await Denied(() => Check(browser));
        await Denied(() => Call(a => a.Rotate(phone.RefreshToken!, default)));
        await Denied(() => Recover(code));
        await Denied(() => OwnerLogin(password));
        // The lockout is gone and the owner reaches the same workspace.
        Assert.Equal(phone.Actor.WorkspaceIds, (await OwnerLogin(changed)).Actor.WorkspaceIds);
        Assert.Equal("revoke", journal.Latest(phone.Actor.UserId)!.Event);
        Assert.Empty(mail.Code);
    }

    [Fact]
    public async Task ConcurrentRecoveriesConsumeTheCodeOnce()
    {
        var code = (await NewCode(await StartOwner())).Code;
        var secrets = Enumerable.Range(0, 6).Select(_ => Guid.NewGuid().ToString()).ToArray();
        var results = await Task.WhenAll(secrets.Select(s => Record.ExceptionAsync(() => Recover(code, next: s))));
        var winner = Assert.Single(Enumerable.Range(0, secrets.Length), i => results[i] == null);
        Assert.All(results.Where(r => r != null), r => Assert.Equal(401, Assert.IsType<ApiFault>(r).Status));
        await OwnerLogin(secrets[winner]);
        await Denied(() => OwnerLogin(secrets[(winner + 1) % secrets.Length]));
    }

    [Fact]
    public async Task GuessingIsBoundedPerNameWithoutLockingSignInOrRevealingAccounts()
    {
        var session = await StartOwner();
        var code = (await NewCode(session)).Code;
        var unknown = "Nobody_" + Guid.NewGuid().ToString("N")[..20];
        // Attempts are counted in fixed quarter hours. Do not start right before one ends.
        var left = 900 - DateTimeOffset.UtcNow.ToUnixTimeSeconds() % 900;
        if (left < 20) await Task.Delay(TimeSpan.FromSeconds(left + 1));
        // Known and unknown names spend the same budget, also when the guesses arrive together.
        foreach (var name in new[] { owner, unknown })
        {
            var results = await Task.WhenAll(Enumerable.Range(0, 14).Select(_ =>
                Record.ExceptionAsync(() => Recover(WrongCode, name))));
            var faults = results.Select(r => Assert.IsType<ApiFault>(r)).ToArray();
            Assert.Equal(10, faults.Count(f => (f.Status, f.Code) == (401, "access.denied")));
            Assert.Equal(4, faults.Count(f => (f.Status, f.Code) == (429, "access.rate_limited")));
        }
        await Refused(429, "access.rate_limited", () => Recover(code));
        await OwnerLogin(password);
        await Check(session);
        Assert.Equal(0, await Sql("SELECT access_failed_count FROM access.app_user WHERE id=$1", session.Actor.UserId));

        // The next window opens by itself. The markers name neither the account nor the typed name.
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.auth_challenge c WHERE c::text ILIKE '%'||$1||'%'", unknown));
        Assert.Equal(0L, await Sql("""
            SELECT count(*) FROM access.auth_challenge WHERE purpose='recovery-attempt'
            AND (owner_id IS NOT NULL OR expires_at > now()+interval '15 minutes')
            """));
        await Sql("""
            UPDATE access.auth_challenge SET expires_at=now()-interval '1 second', binding_digest=id::text
            WHERE purpose='recovery-attempt'
            """);
        await Recover(code);
        Assert.Equal(0L, await Sql(
            "SELECT count(*) FROM access.auth_challenge WHERE purpose='recovery-attempt' AND expires_at < now()"));
    }

    [Fact]
    public async Task RecoveryRespectsClosureStatesAndEvidence()
    {
        var session = await StartOwner();
        var id = session.Actor.UserId;
        var code = (await NewCode(session)).Code;
        var undo = UndoCode();
        async Task Suspension(Func<IAccountSuspension, Task> action)
        {
            await using var scope = root.CreateAsyncScope();
            await action(scope.ServiceProvider.GetRequiredService<IAccountSuspension>());
        }

        await Suspension(s => s.Suspend(Proof(session), new(password, true, undo), default));
        await Denied(() => Recover(code));
        Assert.Equal("closing", await Sql("SELECT state FROM access.app_user WHERE id=$1", id));
        await Suspension(s => s.Cancel(new(password, undo, Username: owner), default));

        // Evidence that disagrees with the database stops only a caller who holds the right code.
        await Sql("UPDATE access.app_user SET revocation_epoch=revocation_epoch+1 WHERE id=$1", id);
        await Denied(() => Recover(WrongCode));
        await Refused(503, "closure.quarantine", () => Recover(code));
        await Sql("UPDATE access.app_user SET revocation_epoch=revocation_epoch-1 WHERE id=$1", id);

        // The refused attempts left the code usable.
        await Recover(code);
        await OwnerLogin(changed);
        Assert.DoesNotContain(code, journal.Evidence);
        Assert.DoesNotContain(changed, journal.Evidence);
    }

    [Fact]
    public async Task DeviceListReportsLastUseWithoutStoringIt()
    {
        var phone = await StartOwner();
        var browser = await OwnerLogin(password, "web");
        var idle = await OwnerLogin(password, "web");
        // The phone last renewed its 10 minute access three hours ago. The idle browser has 10 of 30 minutes left.
        await Sql("""
            UPDATE access.auth_session SET created_at=now()-interval '1 day',
                access_until=now()-interval '170 minutes' WHERE id=$1
            """, phone.Actor.SessionId);
        await Sql("""
            UPDATE access.auth_session SET created_at=now()-interval '1 day',
                idle_until=now()+interval '10 minutes' WHERE id=$1
            """, idle.Actor.SessionId);
        var devices = (await Call(a => a.Devices(Proof(browser), default))).ToDictionary(d => d.DeviceId);
        void Near(Issued issued, TimeSpan ago) => Assert.InRange(
            (DateTimeOffset.UtcNow - devices[issued.Actor.DeviceId].LastUsedAt!.Value - ago).Duration(),
            TimeSpan.Zero, TimeSpan.FromSeconds(30));
        Near(phone, TimeSpan.FromHours(3));
        Near(idle, TimeSpan.FromMinutes(20));
        Near(browser, TimeSpan.Zero);
        Assert.Equal(browser.Actor.DeviceId, Assert.Single(devices.Values, d => d.Current).DeviceId);
    }

    private sealed class LogCapture : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Lines { get; } = new();
        public ILogger CreateLogger(string category) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull
        {
            Lines.Enqueue(state.ToString() ?? "");
            return null;
        }
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? error,
            Func<TState, Exception?, string> format) => Lines.Enqueue(format(state, error) + error);
        public void Dispose() { }
    }

    [Fact]
    public async Task PasswordAndRecoveryRoutesProtectTransportAndSecrets()
    {
        await using var app = await StartHost();
        var logs = new LogCapture();
        void Observe(WebApplication host)
        {
            host.Services.GetRequiredService<ILoggerFactory>().AddProvider(logs);
            host.Configuration["Logging:LogLevel:Default"] = "Trace";
            host.Configuration["Logging:LogLevel:Microsoft.AspNetCore"] = "Trace";
            ((IConfigurationRoot)host.Configuration).Reload();
        }
        Observe(app);
        static HttpClient Client(WebApplication host)
        {
            var client = new HttpClient(new HttpClientHandler { UseCookies = false })
                { BaseAddress = new Uri(host.Urls.Single() + "/v1/auth/") };
            client.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
            return client;
        }
        static async Task<string> Problem(HttpResponseMessage response, HttpStatusCode status)
        {
            Assert.Equal(status, response.StatusCode);
            Assert.False(response.Headers.Contains("Set-Cookie"));
            return Regex.Replace(await response.Content.ReadAsStringAsync(), "\"traceId\":\"[^\"]*\"", "");
        }

        await StartOwner();
        using var web = Client(app);
        var csrf = await web.GetAsync("csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        web.DefaultRequestHeaders.Add("Cookie", Cookie(csrf));
        web.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        var login = await web.PostAsJsonAsync("login", new { username = owner, password, channel = "web" });
        login.EnsureSuccessStatusCode();
        web.DefaultRequestHeaders.Remove("Cookie");
        web.DefaultRequestHeaders.Add("Cookie", Cookie(csrf) + "; " + Cookie(login));

        web.DefaultRequestHeaders.Remove("X-CSRF-Token");
        await Problem(await web.PostAsJsonAsync("recovery-code", new { password }), HttpStatusCode.Forbidden);
        await Problem(await web.PostAsJsonAsync("password",
            new { currentPassword = password, newPassword = changed }), HttpStatusCode.Forbidden);
        web.DefaultRequestHeaders.Add("X-CSRF-Token", token);

        Assert.Equal("""{"supported":true,"createdAt":null}""", await web.GetStringAsync("recovery-code"));
        var wrong = await Problem(await web.PostAsJsonAsync("password",
            new { currentPassword = password + "x", newPassword = changed }), HttpStatusCode.UnprocessableEntity);
        Assert.Contains("password.incorrect", wrong);
        foreach (var next in new[] { changed[..14], new string('x', 129), password })
            await Problem(await web.PostAsJsonAsync("password",
                new { currentPassword = password, newPassword = next }), HttpStatusCode.BadRequest);

        var issued = await web.PostAsJsonAsync("recovery-code", new { password });
        issued.EnsureSuccessStatusCode();
        Assert.True(issued.Headers.CacheControl!.NoStore);
        var body = await issued.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["code", "createdAt"], body.EnumerateObject().Select(p => p.Name));
        var code = body.GetProperty("code").GetString()!;
        var status = await web.GetStringAsync("recovery-code");
        Assert.DoesNotContain(code, status);
        Assert.Equal(body.GetProperty("createdAt").GetDateTimeOffset(),
            JsonDocument.Parse(status).RootElement.GetProperty("createdAt").GetDateTimeOffset());

        var change = await web.PostAsJsonAsync("password", new { currentPassword = password, newPassword = changed });
        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);
        Assert.False(change.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.OK, (await web.GetAsync("session")).StatusCode);

        // No session, cookie or antiforgery proof is needed, and every wrong claim looks the same.
        // The routes share one request budget per address, so continue on a fresh host.
        await using var second = await StartHost();
        Observe(second);
        using var anonymous = Client(second);
        var plain = "Plain_" + Guid.NewGuid().ToString("N")[..20];
        await Run(a => a.Register(new(plain, password), default));
        var recovered = Guid.NewGuid().ToString();
        Task<HttpResponseMessage> Claim(string username, string claim, string next) =>
            anonymous.PostAsJsonAsync("recover", new { username, code = claim, newPassword = next });
        foreach (var malformed in new[] { "", code + "2", code[..^1], code[..^1] + "!", new string('2', 300) })
            await Problem(await Claim(owner, malformed, recovered), HttpStatusCode.BadRequest);
        var done = await Claim(owner, code, recovered);
        Assert.Equal(HttpStatusCode.NoContent, done.StatusCode);
        Assert.False(done.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.Unauthorized, (await web.GetAsync("session")).StatusCode);
        var answers = new HashSet<string>();
        foreach (var (name, claim) in new[] { (owner, code), (owner, WrongCode), (plain, WrongCode), ("Nobody_" + plain[6..], code) })
            answers.Add(await Problem(await Claim(name, claim, recovered), HttpStatusCode.Unauthorized));
        Assert.Contains("access.denied", Assert.Single(answers));

        // The capture sees framework tracing of these routes, but no secret in it.
        Assert.Contains(logs.Lines, l => l.Contains("RecoveryController.Recover", StringComparison.Ordinal));
        Assert.Contains(logs.Lines, l => l.Contains("unprotect", StringComparison.Ordinal));
        foreach (var secret in new[] { password, changed, recovered, code, code.Replace("-", "") })
            Assert.DoesNotContain(logs.Lines, l => l.Contains(secret, StringComparison.OrdinalIgnoreCase));
    }
}
