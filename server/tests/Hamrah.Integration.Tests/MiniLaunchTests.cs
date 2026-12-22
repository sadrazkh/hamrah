using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed class LaunchLog : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Messages { get; } = new();
        public ILogger CreateLogger(string categoryName) => this;
        public void Dispose() { }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? ex,
            Func<TState, Exception?, string> formatter) => Messages.Enqueue(formatter(state, ex) + ex);
    }

    [Fact]
    public async Task MiniLaunchRequiresFreshVerifiedLinkedSubjectAndIsReadOnly()
    {
        var (key, space, _, _) = await StartStream();
        await using var app = await StartHost();
        using var logs = new LaunchLog();
        app.Services.GetRequiredService<ILoggerFactory>().AddProvider(logs);
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        const long id = 13790000345;
        var bot = "123456:" + Guid.NewGuid().ToString("N");
        app.Configuration["Telegram:Enabled"] = "true";
        app.Configuration["Telegram:BotToken"] = bot;
        var marker = "Synthetic_" + Guid.NewGuid().ToString("N");
        string Signed(long stamp, string? signingBot = null, long subject = id)
        {
            var profile = JsonSerializer.Serialize(new { id = subject, first_name = marker });
            using var seed = new HMACSHA256(Encoding.UTF8.GetBytes("WebAppData"));
            using var signed = new HMACSHA256(seed.ComputeHash(Encoding.UTF8.GetBytes(signingBot ?? bot)));
            var bytes = Encoding.UTF8.GetBytes($"auth_date={stamp}\nquery_id=A B\nuser={profile}");
            var hash = Convert.ToHexStringLower(signed.ComputeHash(bytes));
            return $"user={Uri.EscapeDataString(profile)}&hash={hash}&auth_date={stamp}&query_id=A+B";
        }
        async Task Pair()
        {
            await using var lifetime = root.CreateAsyncScope();
            var links = lifetime.ServiceProvider.GetRequiredService<ITelegram>();
            var nonce = await links.Start(key, default);
            await using var claim = root.CreateAsyncScope();
            var code = await claim.ServiceProvider.GetRequiredService<ITelegram>().Claim(nonce, id, default);
            await using var confirm = root.CreateAsyncScope();
            await confirm.ServiceProvider.GetRequiredService<ITelegram>()
                .Confirm(key, new(id.ToString(), code!, password), default);
        }
        const string endpoint = "telegram/mini/exchange";
        Task<HttpResponseMessage> Exchange(string initData) => http.PostAsJsonAsync(endpoint, new { initData });
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var raw = Signed(now);
        Assert.Equal(HttpStatusCode.Conflict, (await Exchange(raw)).StatusCode);
        app.Configuration["Telegram:MiniEnabled"] = "true";
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(raw)).StatusCode);
        await Pair();
        await Sql("UPDATE access.telegram_pair SET linked_at=now()-interval '10 minutes' WHERE subject=$1", id);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync(endpoint, new { initData = raw, user = new { id } })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(Signed(now - 125))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(Signed(now + 600))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(Signed(now, bot + "x"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(Signed(now, subject: id + 1))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(raw + "&auth_date=" + now)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(raw.Replace(marker, "unsigned"))).StatusCode);
        var replay = string.Join('&', raw.Replace("+", "%20").Split('&').Reverse());
        var replies = await Task.WhenAll(Exchange(raw), Exchange(replay));
        var success = Assert.Single(replies, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(replies, r => r.StatusCode == HttpStatusCode.Unauthorized);
        Assert.DoesNotContain(success.Headers, h => h.Key == "Set-Cookie");
        var session = await success.Content.ReadFromJsonAsync<MiniAccess>();
        Assert.NotNull(session);
        Assert.Equal(space, session.WorkspaceId);
        Assert.InRange(session.ExpiresAt, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddMinutes(5));
        Task<HttpResponseMessage> Read(Guid ws) => http.PostAsJsonAsync("graphql", new
        {
            operationName = "Today", variables = new { ws, day = "2026-12-17", zone = Zone, money = true }
        });
        http.DefaultRequestHeaders.Authorization = new("Bearer", session.AccessToken);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Read(space)).StatusCode);
        http.DefaultRequestHeaders.Authorization = new("Mini", session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await Read(space)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Read(Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("auth/session")).StatusCode);
        app.Configuration["Telegram:MiniEnabled"] = "false";
        Assert.Equal(HttpStatusCode.Conflict, (await Read(space)).StatusCode);
        app.Configuration["Telegram:MiniEnabled"] = "true";
        await Sql("UPDATE access.telegram_pair SET mini_expires_at=now()-interval '1 minute' WHERE subject=$1", id);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Read(space)).StatusCode);
        await Sql("UPDATE access.telegram_pair SET mini_expires_at=now()+interval '1 minute' WHERE subject=$1", id);
        await using (var lifetime = root.CreateAsyncScope())
            await lifetime.ServiceProvider.GetRequiredService<ITelegram>().Disconnect(key, new(id.ToString(), password), default);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Read(space)).StatusCode);
        await Pair();
        Assert.Equal(HttpStatusCode.Unauthorized, (await Read(space)).StatusCode);
        http.DefaultRequestHeaders.Authorization = null;
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(raw)).StatusCode);
        Assert.NotEmpty(logs.Messages);
        Assert.DoesNotContain(logs.Messages, message => message.Contains(marker) ||
            message.Contains(bot) || message.Contains(session.AccessToken) || message.Contains("query_id="));
    }
}
