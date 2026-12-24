using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task TelegramEnrollmentRequiresPurposeBoundLoginBeforeExplicitDisconnect()
    {
        const long bot = 827103;
        var subject = RandomNumberGenerator.GetInt32(1_000_000, 1_000_000_000);
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        async Task<TelegramEnrollment?> Enroll(string action, long update, string? code)
        {
            await using var lifetime = root.CreateAsyncScope();
            return await lifetime.ServiceProvider.GetRequiredService<ITelegram>()
                .Enroll(bot, subject, update, now, action, code, "en", default);
        }
        var offer = await Enroll("start", 120, null);
        var joined = await Enroll("accept", 121, offer!.Offer);
        Assert.Equal("sole", joined!.State);
        await Sql("UPDATE access.telegram_pair SET linked_at=now()-interval '10 minutes' WHERE subject=$1", (long)subject);
        await using var app = await StartHost(environment: "Production");
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/telegram/mini/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var token = bot + ":" + Guid.NewGuid().ToString("N");
        app.Configuration["Telegram:Enabled"] = "true";
        app.Configuration["Telegram:MiniEnabled"] = "true";
        app.Configuration["Telegram:BotToken"] = token;
        app.Configuration["Telegram:BotId"] = bot.ToString();
        app.Configuration["Telegram:EnrollmentEnabled"] = "true";
        string Signed(string purpose, long stamp)
        {
            var profile = JsonSerializer.Serialize(new { id = subject });
            var bytes = Encoding.UTF8.GetBytes($"auth_date={stamp}\nstart_param={purpose}\nuser={profile}");
            var secret = HMACSHA256.HashData("WebAppData"u8, Encoding.UTF8.GetBytes(token));
            var hash = Convert.ToHexStringLower(HMACSHA256.HashData(secret, bytes));
            return $"user={Uri.EscapeDataString(profile)}&hash={hash}&auth_date={stamp}&start_param={purpose}";
        }
        var name = Guid.NewGuid().ToString("N");
        var launch = Signed("hamrah_add_login", now);
        Task<HttpResponseMessage> Add(string initData, bool confirm = true) =>
            http.PostAsJsonAsync("add-login", new { initData, username = name, password, confirm });
        Assert.Equal(HttpStatusCode.BadRequest, (await Add(launch, false)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Add(Signed("ordinary", now))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Add(Signed("hamrah_add_login", now - 180))).StatusCode);
        var added = await Add(launch);
        Assert.Equal(HttpStatusCode.NoContent, added.StatusCode);
        Assert.DoesNotContain(added.Headers, h => h.Key == "Set-Cookie");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Add(launch)).StatusCode);
        var issued = await Call(a => a.Login(new(null, password, "android", name), default));
        Assert.Equal(joined.OwnerId, issued.Actor.UserId);
        Assert.Equal(joined.WorkspaceId, Assert.Single(issued.Actor.WorkspaceIds));
        var credential = new Credential("android", issued.AccessToken);
        await using var scope = root.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<ITelegram>()
            .Disconnect(credential, new(subject.ToString(), password), default);
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.telegram_pair WHERE user_id=$1", issued.Actor.UserId));
        Assert.Equal(issued.Actor.UserId, (await Call(a => a.Login(new(null, password, "android", name), default))).Actor.UserId);
    }
}
