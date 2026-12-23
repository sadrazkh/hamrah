using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task MiniDraftRequiresPurposeAndLiveConsentAndRecoversOnlyCardReceipts()
    {
        var (key, space, epoch, _) = await StartStream();
        var book = new Book(this, key, space, epoch);
        var wallet = await book.Open("bank", "100000");
        await book.Open("expense");
        await using var app = await StartHost(environment: "Testing");
        const long id = 13790000346;
        const long botId = 123456;
        var bot = botId + ":" + Guid.NewGuid().ToString("N");
        app.Configuration["Telegram:Enabled"] = "true";
        app.Configuration["Telegram:BotToken"] = bot;
        app.Configuration["Telegram:BotId"] = botId.ToString();
        app.Configuration["Telegram:MiniEnabled"] = "true";
        app.Configuration["Telegram:DraftsEnabled"] = "true";
        app.Configuration["Telegram:ConfirmationsEnabled"] = "true";
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/telegram/mini/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        async Task<T> Links<T>(Func<ITelegram, Task<T>> run)
        {
            await using var scope = app.Services.CreateAsyncScope();
            return await run(scope.ServiceProvider.GetRequiredService<ITelegram>());
        }
        var nonce = await Links(l => l.Start(key, default));
        var code = await Links(l => l.Claim(nonce, id, default));
        await Links(async l => { await l.Confirm(key, new(id.ToString(), code!, password), default); return true; });
        async Task Consent(bool enabled) => await Links(async l =>
        {
            await l.SetDrafts(key, new(id.ToString(), password, enabled), default);
            return true;
        });
        await Sql("UPDATE access.telegram_pair SET linked_at=now()-interval '10 minutes' WHERE subject=$1", id);
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 20;
        object Signed(int offset, string start = "hamrah_drafts", long subject = id)
        {
            var profile = JsonSerializer.Serialize(new { id = subject });
            var data = $"auth_date={now + offset}\nstart_param={start}\nuser={profile}";
            var seed = HMACSHA256.HashData("WebAppData"u8, Encoding.UTF8.GetBytes(bot));
            var hash = Convert.ToHexStringLower(HMACSHA256.HashData(seed, Encoding.UTF8.GetBytes(data)));
            return new { initData = $"user={Uri.EscapeDataString(profile)}&hash={hash}&auth_date={now + offset}&start_param={start}" };
        }
        Task<HttpResponseMessage> Exchange(int n) => http.PostAsJsonAsync("drafts/exchange", Signed(n));
        async Task<string> Token(HttpResponseMessage response) =>
            (await response.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<MiniAccess>())!.AccessToken;
        async Task<HttpResponseMessage> Post(string token, string action, object body)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "drafts/" + action);
            request.Headers.Authorization = new("MiniDraft", token);
            request.Content = JsonContent.Create(body);
            return await http.SendAsync(request);
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Exchange(1)).StatusCode);
        app.Configuration["Telegram:MiniDraftsEnabled"] = "true";
        Assert.Equal(HttpStatusCode.Forbidden, (await Exchange(1)).StatusCode);
        await Consent(true);
        await Sql("UPDATE access.telegram_pair SET drafts_enabled_at=now()-interval '1 minute' WHERE subject=$1", id);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsJsonAsync("exchange", Signed(1))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await http.PostAsJsonAsync("drafts/exchange", Signed(1, "other"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await http.PostAsJsonAsync("drafts/exchange", Signed(1, subject: id + 1))).StatusCode);
        var ordinary = await Token(await http.PostAsJsonAsync("exchange", Signed(1, "other")));
        var ws = new { workspaceId = space };
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(ordinary, "current", ws)).StatusCode);
        var session = await Token(await Exchange(2));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Exchange(2)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(session, "current", new { workspaceId = Guid.NewGuid() })).StatusCode);
        async Task<JsonElement> Call(string action, object body)
        {
            var response = await Post(session, action, body);
            return await response.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        }
        async Task<JsonElement[]> Cards() => (await Call("current", ws)).GetProperty("items").EnumerateArray().ToArray();
        long message = 0;
        async Task<string?> Send(string text)
        {
            await using var scope = app.Services.CreateAsyncScope();
            var services = scope.ServiceProvider;
            return await services.GetRequiredService<Replication>().TelegramDraft(services.GetRequiredService<ITelegram>(),
                id, ++message, DateTimeOffset.UtcNow.ToUnixTimeSeconds(), text, true, default);
        }
        var shared = await Send("Spent 250. Call Sara tomorrow at 9 am.");
        Assert.NotNull(shared);
        var cards = await Cards();
        Assert.Equal(2, cards.Length);
        static Guid Handle(JsonElement item) => item.GetProperty("card").GetGuid();
        var task = Handle(cards.Single(c => c.GetProperty("intent").GetString() == "CreateTask"));
        var expense = Handle(cards.Single(c => Handle(c) != task));
        Assert.Contains(task.ToString("N"), shared);
        object Select(Guid card, string version) => new { workspaceId = space, card, version };
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "review", Select(Guid.NewGuid(), "1"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "review", Select(task, "2"))).StatusCode);
        async Task<Guid> Revise(Guid card, string version, string field, string value) =>
            Handle(await Call("revise", new { workspaceId = space, card, version, field, value }));
        task = await Revise(task, "1", "title", "Call Mina");
        Assert.Contains("Call Mina", await Send($"/review {task:N}"));
        async Task<Guid> Review(Guid card, string version) =>
            (await Call("review", Select(card, version))).GetProperty("operationId").GetGuid();
        object Operation(Guid operationId) => new { workspaceId = space, operationId };
        object Confirm(Guid operationId, bool acknowledge = false) => new { workspaceId = space, operationId, confirm = true, acknowledge };
        var taskOp = await Review(task, "2");
        Assert.Equal(HttpStatusCode.NotFound, (await Post(session, "receipt", Operation(taskOp))).StatusCode);
        Assert.Equal("accepted", (await Call("confirm", Confirm(taskOp))).GetProperty("status").GetString());
        Assert.Equal("accepted", (await Call("confirm", Confirm(taskOp))).GetProperty("status").GetString());
        Assert.Equal(1L, await Sql("SELECT count(*) FROM planning.task WHERE workspace_id=$1", space));
        Assert.Equal(expense, Handle(Assert.Single(await Cards())));
        expense = await Revise(expense, "1", "amount", "125000 rials");
        expense = await Revise(expense, "2", "accountId", wallet.Id.ToString());
        var charge = await Review(expense, "3");
        app.Configuration["Telegram:ConfirmationsEnabled"] = "false";
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(session, "confirm", Confirm(charge))).StatusCode);
        app.Configuration["Telegram:ConfirmationsEnabled"] = "true";
        var warning = await Call("confirm", Confirm(charge));
        var retry = warning.GetProperty("acknowledgeOperationId").GetGuid();
        Assert.Equal(100000m, await book.Balance(wallet));
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "confirm", Confirm(retry))).StatusCode);
        // Lose the committed response, rotate the launch, reconcile by original operation only.
        (await Post(session, "confirm", Confirm(retry, true))).EnsureSuccessStatusCode().Dispose();
        var previous = session;
        session = await Token(await Exchange(3));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(previous, "receipt", Operation(retry))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Post(session, "receipt", Operation(Guid.NewGuid()))).StatusCode);
        var receipt = await Call("receipt", Operation(retry));
        Assert.Equal("accepted", receipt.GetProperty("status").GetString());
        Assert.Equal(retry, receipt.GetProperty("operationId").GetGuid());
        Assert.Empty(await Cards());
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "review", Select(expense, "3"))).StatusCode);
        Assert.Equal(-25000m, await book.Balance(wallet));
        var capture = new { workspaceId = space, text = "Call Sara tomorrow at 9 am." };
        Assert.Equal(1, (await Call("capture", capture)).GetProperty("count").GetInt32());
        var fresh = Handle(Assert.Single(await Cards()));
        var staleOp = await Review(fresh, "1");
        session = await Token(await Exchange(4));
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "confirm", Confirm(staleOp))).StatusCode);
        Assert.True((await Call("dismiss", Select(fresh, "1"))).GetProperty("dismissed").GetBoolean());
        Assert.Empty(await Cards());
        Assert.Equal(HttpStatusCode.Conflict, (await Post(session, "confirm", Confirm(staleOp))).StatusCode);
        await Consent(false);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(session, "receipt", Operation(retry))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Exchange(5)).StatusCode);
        await Consent(true);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(session, "current", ws)).StatusCode);
    }
}
