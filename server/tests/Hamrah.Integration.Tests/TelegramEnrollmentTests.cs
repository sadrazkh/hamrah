using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static long NewBotSubject() => Random.Shared.NextInt64(21000000000, 30000000000);

    private async Task<TelegramEnrollment?> Enrollment(long bot, long subject, long update, string action,
        string? offer = null, long? sent = null)
    {
        await using var lifetime = root.CreateAsyncScope();
        return await lifetime.ServiceProvider.GetRequiredService<ITelegram>().Enroll(bot, subject, update,
            sent ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds(), action, offer, "en", default);
    }

    private async Task AssertPrivateRoot(long subject, Guid owner, Guid workspace)
    {
        Assert.Equal(1L, await Sql("""
            SELECT count(*) FROM access.telegram_pair p
            JOIN access.app_user u ON u.id=p.user_id
            JOIN access.membership m ON m.user_id=u.id
            JOIN access.workspace w ON w.id=m.workspace_id
            JOIN sync.sync_head h ON h.workspace_id=w.id
            WHERE p.subject=$1 AND p.linked_at IS NOT NULL AND p.user_id=$2
              AND p.today_enabled_at IS NULL AND p.drafts_enabled_at IS NULL AND p.mini_id IS NULL
              AND u.state='active' AND u.telegram_origin AND u.password_hash IS NULL AND u.email IS NULL
              AND m.role='owner' AND m.state='active' AND w.kind='personal'
              AND w.id=$3 AND h.revision=0
            """, subject, owner, workspace));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM access.membership WHERE user_id=$1", owner));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.auth_session WHERE user_id=$1", owner));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.device WHERE user_id=$1", owner));
        Assert.Empty(mail.Code);
    }

    [Fact]
    public async Task TelegramEnrollmentAcceptRacesReturnOneRootAndNeverAttachAnotherAccount()
    {
        var subject = NewBotSubject();
        const long bot = 54321;
        var before = (long)(await Sql("SELECT count(*) FROM access.app_user"))!;
        var start = Assert.IsType<TelegramEnrollment>(await Enrollment(bot, subject, 1, "start"));
        Assert.Equal("offered", start.State);
        Assert.Null(start.OwnerId);
        Assert.NotEmpty(start.Offer!);
        Assert.NotEqual(start.Offer, await Sql("SELECT offer_digest FROM access.telegram_registration WHERE subject=$1", subject));
        Assert.Equal(before, await Sql("SELECT count(*) FROM access.app_user"));
        Assert.Null(await Enrollment(bot, subject + 1, 2, "accept", start.Offer));
        Assert.Null(await Enrollment(bot + 1, subject, 2, "accept", start.Offer));
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var answers = await Task.WhenAll(Enumerable.Range(0, 4)
            .Select(_ => Enrollment(bot, subject, 3, "accept", start.Offer, now)));
        var accepted = Assert.Single(answers, row => row is { Replay: false })!;
        Assert.Equal("sole", accepted.State);
        var owner = accepted.OwnerId!.Value;
        var workspace = accepted.WorkspaceId!.Value;
        Assert.All(answers, result =>
        {
            Assert.NotNull(result);
            Assert.Equal(owner, result.OwnerId);
            Assert.Equal(workspace, result.WorkspaceId);
        });
        Assert.Null(await Enrollment(bot, subject, 3, "accept", new string('x', 43), now));
        Assert.Equal(before + 1, await Sql("SELECT count(*) FROM access.app_user"));
        await AssertPrivateRoot(subject, owner, workspace);

        // A separate authenticated username owner cannot assume this identity, even with both pairing proofs.
        var name = Guid.NewGuid().ToString("N");
        await Run(a => a.Register(new(name, password), default));
        var login = await Call(a => a.Login(new(null, password, "android", name), default));
        var key = new Credential("android", login.AccessToken);
        var otherSpace = Assert.Single(login.Actor.WorkspaceIds);
        Assert.NotEqual(workspace, otherSpace);
        await using var create = root.CreateAsyncScope();
        var nonce = await create.ServiceProvider.GetRequiredService<ITelegram>().Start(key, default);
        await using var claim = root.CreateAsyncScope();
        var code = await claim.ServiceProvider.GetRequiredService<ITelegram>().Claim(nonce, subject, default);
        Assert.NotNull(code);
        await using var attempt = root.CreateAsyncScope();
        var failure = await Assert.ThrowsAsync<ApiFault>(() => attempt.ServiceProvider.GetRequiredService<ITelegram>()
            .Confirm(key, new(subject.ToString(), code, password), default));
        Assert.Equal(409, failure.Status);
        await using var lost = root.CreateAsyncScope();
        await Assert.ThrowsAsync<ApiFault>(() => lost.ServiceProvider.GetRequiredService<ITelegram>()
            .Disconnect(key, new(subject.ToString(), password), default));
        var resumed = Assert.IsType<TelegramEnrollment>(await Enrollment(bot, subject, 4, "start"));
        Assert.Equal(owner, resumed.OwnerId);
        Assert.Equal(workspace, resumed.WorkspaceId);
        Assert.Equal(otherSpace, Assert.Single((await Check(login)).WorkspaceIds));
        await AssertPrivateRoot(subject, owner, workspace);
    }

    [Fact]
    public async Task TelegramEnrollmentRejectsExpiredAndDeclinedOffers()
    {
        var subject = NewBotSubject();
        const long bot = 54321;
        var first = Assert.IsType<TelegramEnrollment>(await Enrollment(bot, subject, 1, "start"));
        Assert.Equal("declined", (await Enrollment(bot, subject, 2, "decline", first.Offer))?.State);
        Assert.Null(await Enrollment(bot, subject, 3, "accept", first.Offer));
        var next = Assert.IsType<TelegramEnrollment>(await Enrollment(bot, subject, 4, "start"));
        Assert.NotEqual(first.Offer, next.Offer);
        await Sql("UPDATE access.telegram_registration SET expires_at=now()-interval '1 minute' WHERE subject=$1", subject);
        Assert.Null(await Enrollment(bot, subject, 5, "accept", next.Offer));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_pair WHERE subject=$1", subject));
    }

    [Fact]
    public async Task TelegramEnrollmentWebhookRequiresItsFlagAndFreshPrivateAcceptance()
    {
        var subject = NewBotSubject();
        var key = Guid.NewGuid().ToString("N");
        await using var app = await StartHost(environment: "Production");
        app.Configuration["Telegram:Enabled"] = "true";
        app.Configuration["Telegram:Username"] = "synthetic_bot";
        app.Configuration["Telegram:WebhookSecret"] = key;
        app.Configuration["Telegram:BotId"] = "54321";
        app.Configuration["Telegram:BotToken"] = "54321:" + Guid.NewGuid().ToString("N");
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        http.DefaultRequestHeaders.Add("X-Telegram-Bot-Api-Secret-Token", key);
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        Task<HttpResponseMessage> Send(string text, int update, string type = "private", long offset = 0) =>
            http.PostAsJsonAsync("telegram/webhook", new
            {
                update_id = update,
                message = new
                {
                    message_id = update, date = now + offset, text,
                    from = new { id = subject, is_bot = false, language_code = "en", username = "SyntheticName" },
                    chat = new { id = subject, type }
                }
            });
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/start", 1)).StatusCode);
        app.Configuration["Telegram:EnrollmentEnabled"] = "true";
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/start", 2, "group")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/start", 3, offset: -600)).StatusCode);
        var start = await Send("/start", 4);
        Assert.Equal(HttpStatusCode.OK, start.StatusCode);
        var body = await start.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(body.GetProperty("protect_content").GetBoolean());
        var notice = body.GetProperty("text").GetString()!;
        Assert.Contains("cloud", notice);
        Assert.Contains("losing Telegram", notice);
        var lines = notice.Split('\n');
        var accept = Assert.Single(lines, line => line.StartsWith("/accept ", StringComparison.Ordinal));
        Assert.Contains(lines, line => line.StartsWith("/decline ", StringComparison.Ordinal));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_pair WHERE subject=$1", subject));
        var result = await Send(accept, 5);
        Assert.Equal(HttpStatusCode.OK, result.StatusCode);
        Assert.False(result.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.NoContent, (await Send(accept, 5)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/today", 6)).StatusCode);
        var owner = (Guid)(await Sql("SELECT user_id FROM access.telegram_pair WHERE subject=$1", subject))!;
        var workspace = (Guid)(await Sql("SELECT workspace_id FROM access.membership WHERE user_id=$1", owner))!;
        await AssertPrivateRoot(subject, owner, workspace);

        // Simulate a suspended principal with a stale binding still present.
        await Sql("UPDATE access.app_user SET state='closing', closed_at=now() WHERE id=$1", owner);
        await using var send = root.CreateAsyncScope();
        Assert.False(await send.ServiceProvider.GetRequiredService<ITelegram>().CanReply(54321, subject, owner, default));
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/start", 7)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(accept, 8)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send("/today", 9)).StatusCode);
        Assert.Equal(owner, await Sql("SELECT user_id FROM access.telegram_pair WHERE subject=$1", subject));
        Assert.Equal(workspace, await Sql("SELECT workspace_id FROM access.membership WHERE user_id=$1", owner));
    }

    [Fact]
    public async Task AbandonedEnrollmentOffersAreRemovedOnATimerAndOwnersStay()
    {
        const long bot = 54321;
        async Task<long> Left(long subject) =>
            (long)(await Sql("SELECT count(*) FROM access.telegram_registration WHERE subject=$1", subject))!;
        async Task Age(long subject, int minutes) =>
            await Sql("UPDATE access.telegram_registration SET expires_at=now()-make_interval(mins => $2) WHERE subject=$1", subject, minutes);
        async Task Sweep()
        {
            await using var scope = root.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<ITelegramRetention>().Sweep(default);
        }
        var (waiting, abandoned, declined, owned) = (NewBotSubject(), NewBotSubject(), NewBotSubject(), NewBotSubject());
        var offer = Assert.IsType<TelegramEnrollment>(await Enrollment(bot, waiting, 1, "start"));
        await Enrollment(bot, abandoned, 1, "start");
        await Enrollment(bot, declined, 2, "decline", (await Enrollment(bot, declined, 1, "start"))!.Offer);
        var sole = await Enrollment(bot, owned, 2, "accept", (await Enrollment(bot, owned, 1, "start"))!.Offer);
        await Age(abandoned, 9);
        await Age(owned, 60 * 24 * 90);
        await Sweep();
        // The replay fence outlives the offer, then the row goes without the person returning.
        Assert.Equal(1L, await Left(abandoned));
        await Age(abandoned, 11);
        await Age(declined, 11);
        await Sweep();
        Assert.Equal(0L, await Left(abandoned));
        Assert.Equal(0L, await Left(declined));
        Assert.Equal(1L, await Left(owned));
        Assert.Equal(sole!.OwnerId, (await Enrollment(bot, owned, 3, "start"))?.OwnerId);
        Assert.Equal("sole", (await Enrollment(bot, waiting, 2, "accept", offer.Offer))?.State);
    }

    [Fact]
    public async Task TelegramEnrollmentSuspensionReservesSubjectAfterRemovingLink()
    {
        var subject = NewBotSubject();
        var book = await BookSetup();
        var owner = (await Call(a => a.Check(book.Key, default))).UserId;
        await using var link = root.CreateAsyncScope();
        var nonce = await link.ServiceProvider.GetRequiredService<ITelegram>().Start(book.Key, default);
        await using var claim = root.CreateAsyncScope();
        var code = await claim.ServiceProvider.GetRequiredService<ITelegram>().Claim(nonce, subject, default);
        Assert.NotNull(code);
        await using var confirm = root.CreateAsyncScope();
        await confirm.ServiceProvider.GetRequiredService<ITelegram>()
            .Confirm(book.Key, new(subject.ToString(), code, password), default);
        await using var suspend = root.CreateAsyncScope();
        await suspend.ServiceProvider.GetRequiredService<IAccountSuspension>()
            .Suspend(book.Key, new(password, true, UndoCode()), default);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_pair WHERE user_id=$1", owner));
        Assert.Equal(owner, await Sql("SELECT user_id FROM access.telegram_registration WHERE subject=$1", subject));
        Assert.Null(await Enrollment(54321, subject, 51, "start"));
        Assert.Null(await Enrollment(54321, subject, 52, "accept", UndoCode()));
        await using var send = root.CreateAsyncScope();
        Assert.False(await send.ServiceProvider.GetRequiredService<ITelegram>().CanReply(54321, subject, owner, default));
        Assert.Equal(owner, await Sql("SELECT user_id FROM access.telegram_registration WHERE subject=$1", subject));
    }
}
