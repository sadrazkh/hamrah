using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task PrivateTelegramNeedsBothProofsAndRejectsReplay()
    {
        await using var app = await StartHost();
        var key = Guid.NewGuid().ToString("N");
        app.Configuration["Telegram:Enabled"] = "true";
        app.Configuration["Telegram:Username"] = "example_bot";
        app.Configuration["Telegram:WebhookSecret"] = key;
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var username = "Link_" + Guid.NewGuid().ToString("N")[..18];
        (await http.PostAsJsonAsync("auth/register", new { username, password })).EnsureSuccessStatusCode();
        var login = await http.PostAsJsonAsync("auth/login", new { username, password, channel = "android" });
        var bearer = (await login.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString();
        http.DefaultRequestHeaders.Authorization = new("Bearer", bearer);
        async Task<string> Start()
        {
            var result = await http.PostAsJsonAsync("telegram/start", new {});
            return (await result.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("nonce").GetString()!;
        }
        var stale = await Start();
        var nonce = await Start();
        var id = Random.Shared.NextInt64(10000000000, 20000000000);
        using var bot = new HttpClient { BaseAddress = http.BaseAddress };
        bot.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        Task<HttpResponseMessage> Claim(string ticket, string type = "private") => bot.PostAsJsonAsync("telegram/webhook",
            new { message = new { text = "/start " + ticket, from = new { id, is_bot = false }, chat = new { type, id } } });
        Assert.Equal(HttpStatusCode.Forbidden, (await Claim(nonce)).StatusCode);
        bot.DefaultRequestHeaders.Add("X-Telegram-Bot-Api-Secret-Token", key);
        Assert.Equal(HttpStatusCode.NoContent, (await Claim(stale)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Claim(nonce,"group")).StatusCode);
        var answer = await (await Claim(nonce)).Content.ReadFromJsonAsync<JsonElement>();
        var code = answer.GetProperty("text").GetString()!.Split('\n')[^1];
        Assert.Equal(HttpStatusCode.NoContent, (await Claim(nonce)).StatusCode);
        var subject = id.ToString();
        var proof = new { subject, code, password };
        var wrong = proof with { code = code == "12345678" ? "87654321" : "12345678" };
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync("telegram/confirm", wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync("telegram/confirm", proof)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync("telegram/confirm", proof)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync("telegram/start", new {})).StatusCode);
        var status = await http.GetFromJsonAsync<JsonElement>("telegram/link");
        Assert.True(status.GetProperty("linked").GetBoolean());
        var other = "Second_" + Guid.NewGuid().ToString("N")[..16];
        http.DefaultRequestHeaders.Authorization = null;
        (await http.PostAsJsonAsync("auth/register", new { username = other, password })).EnsureSuccessStatusCode();
        var second = await http.PostAsJsonAsync("auth/login", new { username = other, password, channel = "android" });
        var actor = await second.Content.ReadFromJsonAsync<JsonElement>();
        http.DefaultRequestHeaders.Authorization = new("Bearer", actor.GetProperty("accessToken").GetString());
        var expired = await Start();
        await Sql("UPDATE access.telegram_pair SET expires_at=now()-interval '1 minute' WHERE user_id=$1",
            actor.GetProperty("userId").GetGuid());
        Assert.Equal(HttpStatusCode.NoContent, (await Claim(expired)).StatusCode);
        var occupied = await (await Claim(await Start())).Content.ReadFromJsonAsync<JsonElement>();
        var next = proof with { code = occupied.GetProperty("text").GetString()!.Split('\n')[^1] };
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync("telegram/confirm", next)).StatusCode);
        http.DefaultRequestHeaders.Authorization = new("Bearer", bearer);
        app.Configuration["Telegram:Enabled"] = "false";
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync("telegram/disconnect", new { subject, password })).StatusCode);
        Assert.False((await http.GetFromJsonAsync<JsonElement>("telegram/link")).GetProperty("linked").GetBoolean());
    }
}
