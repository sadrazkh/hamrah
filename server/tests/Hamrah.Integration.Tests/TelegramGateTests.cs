using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace Hamrah.Integration.Tests;

// A Production host with an unreachable database. Any request that passed a gate would answer 503,
// so every expected refusal also proves that nothing reached storage.
public sealed class TelegramGateTests
{
    private const string Secret = "synthetic-webhook-secret-synthetic-1234";
    private const string Bot = "54321:synthetic-token-synthetic-token-12345";
    private static readonly string[] drafts = ["exchange", "current", "capture", "dismiss", "revise", "review", "confirm", "receipt"];

    // Every switch and value each feature needs. A test removes or changes one of them.
    private static Dictionary<string, string?> Complete() => new()
    {
        ["TrustedProxy"] = "127.0.0.1", ["Telegram:Enabled"] = "true", ["Telegram:Username"] = "synthetic_bot",
        ["Telegram:WebhookSecret"] = Secret, ["Telegram:BotId"] = "54321", ["Telegram:BotToken"] = Bot,
        ["Telegram:MiniEnabled"] = "true", ["Telegram:EnrollmentEnabled"] = "true", ["Telegram:DraftsEnabled"] = "true",
        ["Telegram:MiniDraftsEnabled"] = "true", ["Telegram:ConfirmationsEnabled"] = "true"
    };

    private static async Task<WebApplication> Start(Dictionary<string, string?> settings)
    {
        var app = await PipelineHost.Start("Production", settings);
        Assert.True(app.Environment.IsProduction());
        return app;
    }

    private static HttpClient Client(WebApplication app)
    {
        var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/telegram/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        return http;
    }

    private static async Task<HttpStatusCode> Message(HttpClient http, string text)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "webhook")
        {
            Content = JsonContent.Create(new
            {
                update_id = 7,
                message = new
                {
                    message_id = 7, date = DateTimeOffset.UtcNow.ToUnixTimeSeconds(), text,
                    from = new { id = 21000000001, is_bot = false }, chat = new { id = 21000000001, type = "private" }
                }
            })
        };
        request.Headers.Add("X-Telegram-Bot-Api-Secret-Token", Secret);
        return (await http.SendAsync(request)).StatusCode;
    }

    private static string Launch(string purpose, string token = Bot, long age = 5)
    {
        const string profile = "{\"id\":21000000001}";
        var stamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - age;
        var key = HMACSHA256.HashData("WebAppData"u8, Encoding.UTF8.GetBytes(token));
        var hash = Convert.ToHexStringLower(HMACSHA256.HashData(key,
            Encoding.UTF8.GetBytes($"auth_date={stamp}\nstart_param={purpose}\nuser={profile}")));
        return $"user={Uri.EscapeDataString(profile)}&hash={hash}&auth_date={stamp}&start_param={purpose}";
    }

    private static async Task<HttpStatusCode> AddLogin(HttpClient http, string? launch = null) =>
        (await http.PostAsJsonAsync("mini/add-login", new
        {
            initData = launch ?? Launch("hamrah_add_login"), username = "synthetic_user", password = "synthetic password sample", confirm = true
        })).StatusCode;

    private static async Task<HttpStatusCode> Draft(HttpClient http, string route)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "mini/drafts/" + route);
        var (workspaceId, card, version) = (Guid.NewGuid(), Guid.NewGuid(), "1");
        if (route != "exchange") request.Headers.Authorization = new("MiniDraft", "synthetic-session");
        request.Content = JsonContent.Create<object>(route switch
        {
            "exchange" => new { initData = Launch("hamrah_drafts") },
            "current" => new { workspaceId },
            "capture" => new { workspaceId, text = "Call Sara tomorrow" },
            "revise" => new { workspaceId, card, version, field = "title", value = "Sample" },
            "confirm" => new { workspaceId, operationId = Guid.NewGuid(), confirm = true, acknowledge = false },
            "receipt" => new { workspaceId, operationId = Guid.NewGuid() },
            _ => new { workspaceId, card, version }
        });
        return (await http.SendAsync(request)).StatusCode;
    }

    [Fact]
    public async Task ProductionWithoutFlagsRefusesEveryEnrollmentAndMiniDraftRoute()
    {
        await using (var app = await Start(new() { ["TrustedProxy"] = "127.0.0.1" }))
        using (var http = Client(app))
        {
            foreach (var text in new[] { "/start", "/accept sample", "/decline sample" })
                Assert.Equal(HttpStatusCode.Forbidden, await Message(http, text));
            Assert.Equal(HttpStatusCode.NotFound, await AddLogin(http));
            foreach (var route in drafts) Assert.Equal(HttpStatusCode.Conflict, await Draft(http, route));
        }
        // The bot itself is on, with its token, and only the optional features stay at their defaults.
        var settings = Complete();
        foreach (var flag in new[] { "MiniEnabled", "EnrollmentEnabled", "DraftsEnabled", "MiniDraftsEnabled", "ConfirmationsEnabled" })
            settings.Remove("Telegram:" + flag);
        await using var bot = await Start(settings);
        using var client = Client(bot);
        foreach (var text in new[] { "/start", "/accept sample", "/decline sample" })
            Assert.Equal(HttpStatusCode.NoContent, await Message(client, text));
        Assert.Equal(HttpStatusCode.NotFound, await AddLogin(client));
        foreach (var route in drafts) Assert.Equal(HttpStatusCode.Conflict, await Draft(client, route));
    }

    [Theory]
    [InlineData("Telegram:Enabled", HttpStatusCode.Forbidden, HttpStatusCode.Conflict)]
    [InlineData("Telegram:EnrollmentEnabled", HttpStatusCode.NoContent, HttpStatusCode.NotFound)]
    [InlineData("Telegram:BotId", HttpStatusCode.NoContent, HttpStatusCode.BadRequest)]
    [InlineData("Telegram:WebhookSecret", HttpStatusCode.Forbidden, null)]
    [InlineData("Telegram:MiniEnabled", null, HttpStatusCode.Conflict)]
    [InlineData("Telegram:BotToken", null, HttpStatusCode.Conflict)]
    public async Task ProductionEnrollmentNeedsEverySetting(string missing, HttpStatusCode? webhook, HttpStatusCode? login)
    {
        var settings = Complete();
        settings.Remove(missing);
        await using var app = await Start(settings);
        using var http = Client(app);
        // Null marks a setting this route does not use, so the request gets as far as the unreachable database.
        Assert.Equal(webhook ?? HttpStatusCode.ServiceUnavailable, await Message(http, "/start"));
        Assert.Equal(login ?? HttpStatusCode.ServiceUnavailable, await AddLogin(http));
    }

    [Theory]
    [InlineData("Telegram:EnrollmentEnabled")]
    [InlineData("Telegram:MiniEnabled")]
    [InlineData("Telegram:MiniDraftsEnabled")]
    [InlineData("Telegram:DraftsEnabled")]
    [InlineData("Telegram:ConfirmationsEnabled")]
    public async Task OneFlagAloneOpensNothingInProduction(string flag)
    {
        await using var app = await Start(new() { ["TrustedProxy"] = "127.0.0.1", [flag] = "true" });
        using var http = Client(app);
        Assert.Equal(HttpStatusCode.Forbidden, await Message(http, "/start"));
        Assert.Equal(flag == "Telegram:EnrollmentEnabled" ? HttpStatusCode.Conflict : HttpStatusCode.NotFound, await AddLogin(http));
        foreach (var route in drafts) Assert.Equal(HttpStatusCode.Conflict, await Draft(http, route));
    }

    [Fact]
    public async Task AnotherBotTokenAndForgedOrStaleLaunchesStayRefusedInProduction()
    {
        await using (var app = await Start(Complete()))
        using (var http = Client(app))
        {
            var valid = Launch("hamrah_add_login");
            foreach (var launch in new[] { valid[..^1] + "x", Launch("hamrah_drafts"), Launch("other"),
                Launch("hamrah_add_login", "54321:another-synthetic-token-synthetic-12"), "user=1" })
                Assert.Equal(HttpStatusCode.Unauthorized, await AddLogin(http, launch));
        }
        var settings = Complete();
        settings["Telegram:BotToken"] = "99999:synthetic-token-synthetic-token-12345";
        await using var other = await Start(settings);
        using var client = Client(other);
        Assert.Equal(HttpStatusCode.NoContent, await Message(client, "/start"));
        Assert.Equal(HttpStatusCode.BadRequest, await AddLogin(client));
    }

    // Kept on purpose. The missing evidence is listed in docs/mini-draft-prerequisites.md.
    [Theory]
    [InlineData("Production")]
    [InlineData("Staging")]
    public async Task MiniDraftsStayClosedOutsideTestingEvenWithEveryFlagOn(string environment)
    {
        await using var app = await PipelineHost.Start(environment, Complete());
        using var http = Client(app);
        foreach (var route in drafts) Assert.Equal(HttpStatusCode.Conflict, await Draft(http, route));
    }
}
