using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Hamrah.Contracts;
using Hamrah.Host;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private const string BotToken = "424242:synthetic-token-synthetic-token-12345";
    private const string Spoken = "Call Sara tomorrow at 9 am.";

    // Telegram and the speech provider in one synthetic network. Records each outgoing call in order.
    private sealed class VoiceNet : HttpMessageHandler
    {
        private readonly Channel<JsonElement> messages = Channel.CreateUnbounded<JsonElement>();
        private readonly ConcurrentQueue<string> calls = new();
        public string[] Calls => [.. calls];
        public byte[] Audio = OpusClip.Make(3);
        public string Unique = "unique-3", Path = "voice/file_7.oga", Answer = Spoken, Upload = "";
        public Func<string, Task<HttpResponseMessage?>> On = _ => Task.FromResult<HttpResponseMessage?>(null);

        public async Task<JsonElement> Message()
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            return await messages.Reader.ReadAsync(limit.Token);
        }

        public bool Silent => !messages.Reader.TryPeek(out _);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var url = request.RequestUri!.AbsoluteUri;
            var kind = url switch
            {
                "https://telegram.test/api/bot" + BotToken + "/getFile" => "getFile",
                "https://telegram.test/api/bot" + BotToken + "/sendMessage" => "sendMessage",
                "https://speech.test/transcribe" or "https://other.test/transcribe" => "speech",
                _ when url == $"https://telegram.test/api/file/bot{BotToken}/{Path}" => "file",
                _ => "unexpected " + url
            };
            var body = request.Content == null ? "" : Encoding.Latin1.GetString(await request.Content.ReadAsByteArrayAsync(ct));
            calls.Enqueue(kind);
            if (await On(kind) is { } answer) return answer;
            if (kind == "speech") Upload = body;
            if (kind == "sendMessage") messages.Writer.TryWrite(JsonDocument.Parse(body).RootElement.Clone());
            return new(HttpStatusCode.OK)
            {
                Content = kind switch
                {
                    "getFile" => JsonContent.Create(new { ok = true, result = new { file_id = "file-3", file_unique_id = Unique, file_path = Path } }),
                    "file" => new ByteArrayContent(Audio),
                    "speech" => JsonContent.Create(new { text = Answer }),
                    _ => JsonContent.Create(new { ok = true, result = new { } })
                }
            };
        }
    }

    private sealed class EveryLog : ILoggerProvider, ILogger
    {
        private readonly StringBuilder text = new();
        public override string ToString() { lock (text) return text.ToString(); }
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull { Add(state.ToString()); return null; }
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Debug;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => Add(formatter(state, exception) + exception);
        private void Add(string? line) { lock (text) text.AppendLine(line); }
        public void Dispose() { }
    }

    private sealed class VoiceChat(DatabaseTests test) : IAsyncDisposable
    {
        public readonly VoiceNet Net = new();
        public readonly EveryLog Log = new();
        public readonly long Id = Random.Shared.NextInt64(10000000000, 20000000000);
        public WebApplication App = null!;
        public HttpClient Owner = null!, Bot = null!;
        public Guid User, Space;
        private long message = 100;
        private string password => test.password;

        public async Task Open()
        {
            App = await test.StartHost(setup: builder =>
            {
                // ASP.NET prints action arguments, so every message body, at Trace. No deployment may log at that level.
                builder.Logging.SetMinimumLevel(LogLevel.Debug).AddProvider(Log);
                builder.Services.AddHttpClient<TelegramApi>().ConfigurePrimaryHttpMessageHandler(() => Net);
                builder.Services.AddHttpClient<SpeechGateway>().ConfigurePrimaryHttpMessageHandler(() => Net);
            });
            var key = Guid.NewGuid().ToString("N");
            foreach (var (name, value) in new[]
            {
                ("Telegram:Enabled", "true"), ("Telegram:Username", "example_bot"), ("Telegram:WebhookSecret", key),
                ("Telegram:DraftsEnabled", "true"), ("Telegram:BotToken", BotToken), ("Telegram:ApiBase", "https://telegram.test/api/"),
                ("Telegram:VoiceEnabled", "true"), ("Speech:Enabled", "true"), ("Speech:Endpoint", "https://speech.test/transcribe"),
                ("Speech:Model", "synthetic"), ("Speech:Key", "synthetic-speech-key"), ("Speech:ProviderName", "ElevenLabs")
            }) App.Configuration[name] = value;
            Owner = new() { BaseAddress = new Uri(App.Urls.Single() + "/v1/") };
            Owner.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
            var username = "Voice_" + Guid.NewGuid().ToString("N")[..18];
            (await Owner.PostAsJsonAsync("auth/register", new { username, password })).EnsureSuccessStatusCode();
            var login = await (await Owner.PostAsJsonAsync("auth/login", new { username, password, channel = "android" }))
                .Content.ReadFromJsonAsync<JsonElement>();
            User = login.GetProperty("userId").GetGuid();
            Space = login.GetProperty("workspaceIds")[0].GetGuid();
            Owner.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());
            Bot = new() { BaseAddress = Owner.BaseAddress };
            Bot.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
            Bot.DefaultRequestHeaders.Add("X-Telegram-Bot-Api-Secret-Token", key);
            await Link();
        }

        public async Task Link()
        {
            var start = await (await Owner.PostAsJsonAsync("telegram/start", new { })).Content.ReadFromJsonAsync<JsonElement>();
            var code = (await Say("/start " + start.GetProperty("nonce").GetString()))!.Split('\n')[^1];
            await Post("confirm", new { subject = Id.ToString(), code, password });
            await Drafts(true);
        }

        private async Task Post(string path, object body) =>
            Assert.Equal(HttpStatusCode.NoContent, (await Owner.PostAsJsonAsync("telegram/" + path, body)).StatusCode);
        public Task Drafts(bool enabled) => Post("drafts", new { subject = Id.ToString(), password, enabled });
        public Task Unlink() => Post("disconnect", new { subject = Id.ToString(), password });

        public async Task<HttpResponseMessage> Deliver(string field, object value, long number, long? sender = null) =>
            await Bot.PostAsJsonAsync("telegram/webhook", new
            {
                message = new Dictionary<string, object>
                {
                    [field] = value, ["message_id"] = number, ["date"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 1,
                    ["from"] = new { id = sender ?? Id, is_bot = false }, ["chat"] = new { type = "private", id = sender ?? Id }
                }
            });

        private static async Task<string?> Text(HttpResponseMessage response)
        {
            if (response.StatusCode == HttpStatusCode.NoContent) return null;
            response.EnsureSuccessStatusCode();
            var reply = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(reply.GetProperty("protect_content").GetBoolean());
            return reply.GetProperty("text").GetString();
        }

        public long Last => message;
        public async Task<string?> Say(string text) => await Text(await Deliver("text", text, ++message));
        public async Task<string?> Voice(int duration = 3, string? mime = "audio/ogg", int? size = null) =>
            await Text(await Deliver("voice", new { file_id = "file-3", file_unique_id = "unique-3", duration, mime_type = mime,
                file_size = size ?? Net.Audio.Length }, ++message));

        public static string Command(string? reply, string name) => reply!.Split('\n')
            .Single(line => line.StartsWith("/" + name + "_", StringComparison.Ordinal));

        public async Task Settle()
        {
            var queue = App.Services.GetRequiredService<VoiceQueue>();
            for (var i = 0; queue.Active > 0 && i < 400; i++) await Task.Delay(50);
            Assert.Equal(0, queue.Active);
        }

        public async Task<long> Captures() =>
            (long)(await test.Sql("SELECT count(*) FROM assistant.capture WHERE workspace_id=$1", Space))!;

        public async ValueTask DisposeAsync()
        {
            Owner.Dispose();
            Bot.Dispose();
            await App.DisposeAsync();
        }
    }

    private async Task<VoiceChat> OpenVoiceChat()
    {
        var chat = new VoiceChat(this);
        await chat.Open();
        return chat;
    }

    private async Task<bool> VoiceRowContains(Guid user, string text) => (bool)(await Sql("""
        SELECT to_jsonb(v)::text LIKE '%' || $2 || '%' OR position(convert_to($2,'UTF8') in coalesce(v.sealed,'')) > 0
        FROM access.telegram_voice v WHERE user_id=$1
        """, user, text))!;

    [Fact]
    public async Task TelegramVoiceSendsOnlyTheApprovedClipOnceAndLeavesTheDraftToTheUser()
    {
        await using var chat = await OpenVoiceChat();
        var net = chat.Net;
        chat.App.Configuration["Telegram:VoiceEnabled"] = "false";
        Assert.Null(await chat.Voice());
        chat.App.Configuration["Telegram:VoiceEnabled"] = "true";

        var offer = await chat.Voice();
        foreach (var part in new[] { "ElevenLabs (speech.test)", "تلگرام", "3 ثانیه", "/cancel_" }) Assert.Contains(part, offer);
        var send = VoiceChat.Command(offer, "send");
        Assert.False(await VoiceRowContains(chat.User, "file-3"));
        Assert.False(await VoiceRowContains(chat.User, send[6..]));
        Assert.Equal(HttpStatusCode.NoContent, (await chat.Deliver("text", send, 9000, chat.Id + 1)).StatusCode);
        Assert.Contains("دیگر معتبر نیست", await chat.Say("/send_" + Guid.NewGuid().ToString("N")));
        Assert.Empty(net.Calls);

        Assert.Contains("در حال تبدیل", await chat.Say(send));
        var preview = await net.Message();
        var text = preview.GetProperty("text").GetString()!;
        Assert.Equal(chat.Id, preview.GetProperty("chat_id").GetInt64());
        Assert.False(preview.GetProperty("protect_content").GetBoolean());
        Assert.Contains(Spoken, text);
        Assert.Contains("filename=\"clip.ogg\"", net.Upload);
        Assert.Equal(["getFile", "file", "speech", "sendMessage"], net.Calls);
        Assert.False(await VoiceRowContains(chat.User, Spoken));
        Assert.Equal(0L, await chat.Captures());

        // A repeated delivery is silent. A repeated tap is refused. Neither pays again.
        Assert.Equal(HttpStatusCode.NoContent, (await chat.Deliver("text", send, chat.Last)).StatusCode);
        Assert.Contains("دیگر معتبر نیست", await chat.Say(send));
        await chat.Settle();
        Assert.Equal(4, net.Calls.Length);

        var capture = VoiceChat.Command(text, "capture");
        Assert.Contains("Call Sara", await chat.Say(capture));
        Assert.Equal(1L, await chat.Captures());
        Assert.Contains("دیگر در دسترس نیست", await chat.Say(capture));
        Assert.Equal(1L, await chat.Captures());
        Assert.Equal(0L, await Sql("SELECT count(*) FROM planning.task WHERE workspace_id=$1", chat.Space));

        var log = chat.Log.ToString();
        Assert.Contains("telegram/webhook", log); // The log provider does see request activity.
        foreach (var secret in new[] { BotToken, "synthetic-token", "synthetic-speech-key", "file_7", "file-3", Spoken, send[6..], capture[9..] })
            Assert.DoesNotContain(secret, log);
    }

    [Fact]
    public async Task ACorrectedTelegramTranscriptIsOrdinaryTypedTextAndEndsThePreview()
    {
        await using var chat = await OpenVoiceChat();
        await chat.Say(VoiceChat.Command(await chat.Voice(), "send"));
        var capture = VoiceChat.Command((await chat.Net.Message()).GetProperty("text").GetString(), "capture");
        Assert.Contains("Call Mina", await chat.Say("Call Mina tomorrow at 9 am."));
        Assert.Contains("دیگر در دسترس نیست", await chat.Say(capture));
        Assert.Equal(1L, await chat.Captures());
    }

    [Theory]
    [InlineData("clip")]
    [InlineData("unlink")]
    [InlineData("relink")]
    [InlineData("consent")]
    [InlineData("renewed")]
    [InlineData("provider")]
    [InlineData("expiry")]
    [InlineData("cancel")]
    [InlineData("disabled")]
    public async Task AWithdrawnTelegramVoiceOfferNeverLeavesTheServer(string change)
    {
        await using var chat = await OpenVoiceChat();
        var offer = await chat.Voice();
        await Withdraw(chat, change, VoiceChat.Command(offer, "cancel"));
        var reply = await chat.Say(VoiceChat.Command(offer, "send"));
        if (change is "unlink" or "consent" or "disabled") Assert.Null(reply);
        else Assert.Contains("دیگر معتبر نیست", reply);
        await chat.Settle();
        Assert.Empty(chat.Net.Calls);
    }

    private async Task Withdraw(VoiceChat chat, string change, string cancel)
    {
        switch (change)
        {
            case "clip": await chat.Voice(5); break;
            case "unlink": await chat.Unlink(); break;
            case "relink":
                await chat.Unlink();
                await chat.Link();
                break;
            case "consent": await chat.Drafts(false); break;
            case "renewed":
                await chat.Drafts(false);
                await chat.Drafts(true);
                break;
            case "provider": chat.App.Configuration["Speech:Endpoint"] = "https://other.test/transcribe"; break;
            case "expiry":
                await Sql("UPDATE access.telegram_voice SET expires_at=now()-interval '1 second' WHERE user_id=$1", chat.User);
                break;
            case "cancel": Assert.Contains("لغو شد", await chat.Say(cancel)); break;
            case "disabled": chat.App.Configuration["Telegram:VoiceEnabled"] = "false"; break;
        }
    }

    [Theory]
    [InlineData("file", "clip")]
    [InlineData("file", "unlink")]
    [InlineData("file", "renewed")]
    [InlineData("file", "expiry")]
    [InlineData("file", "cancel")]
    [InlineData("speech", "clip")]
    [InlineData("speech", "unlink")]
    [InlineData("speech", "renewed")]
    [InlineData("speech", "cancel")]
    public async Task WithdrawalDuringVoiceConversionStopsTheUploadOrDiscardsTheText(string during, string change)
    {
        await using var chat = await OpenVoiceChat();
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        chat.Net.On = async kind =>
        {
            if (kind != during) return null;
            reached.TrySetResult();
            await resume.Task;
            return null;
        };
        var interim = await chat.Say(VoiceChat.Command(await chat.Voice(), "send"));
        await reached.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await Withdraw(chat, change, VoiceChat.Command(interim, "cancel"));
        resume.SetResult();
        await chat.Settle();
        Assert.Equal(during == "file" ? ["getFile", "file"] : ["getFile", "file", "speech"], chat.Net.Calls);
        Assert.True(chat.Net.Silent);
    }

    // The person withdrew nothing and is waiting, so silence would be wrong here.
    [Fact]
    public async Task AVoiceProviderChangedAfterApprovalGetsNoAudioAndTheUserIsTold()
    {
        await using var chat = await OpenVoiceChat();
        var send = VoiceChat.Command(await chat.Voice(), "send");
        chat.Net.On = async kind =>
        {
            if (kind == "file") await Withdraw(chat, "provider", "");
            return null;
        };
        await chat.Say(send);
        var reply = await chat.Net.Message();
        Assert.Contains("تبدیل نشد", reply.GetProperty("text").GetString());
        Assert.True(reply.GetProperty("protect_content").GetBoolean());
        await chat.Settle();
        Assert.Equal(["getFile", "file", "sendMessage"], chat.Net.Calls);
        Assert.Contains("دیگر معتبر نیست", await chat.Say(send));
    }

    [Theory]
    [InlineData("getFile", "error")]
    [InlineData("getFile", "changed")]
    [InlineData("getFile", "path")]
    [InlineData("getFile", "json")]
    [InlineData("file", "redirect")]
    [InlineData("file", "size")]
    [InlineData("file", "long")]
    [InlineData("file", "music")]
    [InlineData("speech", "error")]
    [InlineData("speech", "control")]
    public async Task AFailedTelegramConversionAsksForANewClipAndIsNeverRetried(string last, string problem)
    {
        await using var chat = await OpenVoiceChat();
        var net = chat.Net;
        var offer = await chat.Voice();
        switch (problem)
        {
            case "changed": net.Unique = "unique-4"; break;
            case "path": net.Path = "../../secret"; break;
            case "size": net.Audio = OpusClip.Make(4); break;
            case "music": net.Audio = [.. "OggS"u8, .. new byte[net.Audio.Length - 4]]; break;
            case "control": net.Answer = "a\u0001b"; break;
            case "long": // More audio than declared in the same number of bytes.
                net.Audio = OpusClip.Make(62, 1);
                offer = await chat.Voice(size: net.Audio.Length);
                break;
        }
        net.On = kind => Task.FromResult(kind != last ? null : problem switch
        {
            "error" => new HttpResponseMessage(HttpStatusCode.BadGateway),
            "json" => new(HttpStatusCode.OK) { Content = new StringContent("[]") },
            "redirect" => new(HttpStatusCode.Redirect) { Headers = { Location = new("https://elsewhere.test/") } },
            _ => (HttpResponseMessage?)null
        });
        var send = VoiceChat.Command(offer, "send");
        await chat.Say(send);
        Assert.Contains("تبدیل نشد", (await net.Message()).GetProperty("text").GetString());
        await chat.Settle();
        string[] steps = ["getFile", "file", "speech"];
        Assert.Equal([.. steps[..(Array.IndexOf(steps, last) + 1)], "sendMessage"], net.Calls);
        Assert.Contains("دیگر معتبر نیست", await chat.Say(send));
        Assert.DoesNotContain("synthetic-token", chat.Log.ToString());
    }

    [Fact]
    public async Task UnsuitableTelegramAudioIsRefusedBeforeAnyRequest()
    {
        await using var chat = await OpenVoiceChat();
        var offer = await chat.Voice();
        foreach (var reply in new[] { await chat.Voice(61), await chat.Voice(0), await chat.Voice(mime: "audio/mpeg"),
            await chat.Voice(mime: null), await chat.Voice(size: 0), await chat.Voice(size: TelegramApi.MaxFile + 1) })
            Assert.Contains("پیام صوتی معمولی تا 60 ثانیه", reply);
        Assert.Contains("دیگر معتبر نیست", await chat.Say(VoiceChat.Command(offer, "send")));
        Assert.Empty(chat.Net.Calls);
    }

    [Fact]
    public async Task ParallelTelegramApprovalsPayOnceAndTheDailyLimitHolds()
    {
        await using var chat = await OpenVoiceChat();
        chat.App.Configuration["Telegram:VoiceDailyClips"] = "2";
        for (var round = 1; round <= 2; round++)
        {
            var send = VoiceChat.Command(await chat.Voice(), "send");
            var first = chat.Last + 1;
            await Task.WhenAll(Enumerable.Range(0, 4).Select(i => chat.Deliver("text", send, first + i)));
            while (chat.Last < first + 3) await chat.Say("/unknown");
            await chat.Net.Message();
            await chat.Settle();
            Assert.Equal(round, chat.Net.Calls.Count(c => c == "speech"));
        }
        Assert.Contains("سهم امروز", await chat.Voice());
        await chat.Unlink();
        await chat.Link();
        Assert.Contains("سهم امروز", await chat.Voice());
        await Sql("UPDATE access.telegram_voice SET day=day-1 WHERE user_id=$1", chat.User);
        Assert.Contains("/send_", await chat.Voice());
    }

    [Fact]
    public async Task AFullVoiceQueueRefusesBeforeTheClaimSoTheRepeatedDeliveryStillWorks()
    {
        await using var chat = await OpenVoiceChat();
        chat.App.Configuration["Telegram:VoiceDailyClips"] = "500";
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        chat.Net.On = async kind =>
        {
            if (kind == "getFile") await resume.Task;
            return null;
        };
        var queue = chat.App.Services.GetRequiredService<VoiceQueue>();
        for (var i = 0; i < 32; i++) await chat.Say(VoiceChat.Command(await chat.Voice(), "send"));
        Assert.Equal(32, queue.Active);
        var send = VoiceChat.Command(await chat.Voice(), "send");
        var number = chat.Last + 1;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await chat.Deliver("text", send, number)).StatusCode);
        resume.SetResult();
        await chat.Settle();
        // Each new clip withdrew the one before it, so nothing was uploaded for the backlog.
        Assert.DoesNotContain("speech", chat.Net.Calls);
        Assert.Equal(HttpStatusCode.OK, (await chat.Deliver("text", send, number)).StatusCode);
        Assert.Contains(Spoken, (await chat.Net.Message()).GetProperty("text").GetString());
        await chat.Settle();
        Assert.Single(chat.Net.Calls, c => c == "speech");
    }

    [Fact]
    public async Task RetentionClearsExpiredVoiceStateAndKeepsTodaysCount()
    {
        await using var chat = await OpenVoiceChat();
        await chat.Voice();
        async Task<object?> Row(string column) =>
            await Sql($"SELECT {column} FROM access.telegram_voice WHERE user_id=$1", chat.User);
        async Task Sweep()
        {
            await using var scope = chat.App.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<ITelegramRetention>().Sweep(default);
        }
        await Sweep();
        Assert.Equal("offered", await Row("state"));
        await Sql("UPDATE access.telegram_voice SET used=4, expires_at=now()-interval '1 second' WHERE user_id=$1", chat.User);
        await Sweep();
        Assert.Equal(true, await Row("state IS NULL AND sealed IS NULL AND secret_digest IS NULL AND binding IS NULL"));
        Assert.Equal(4, await Row("used"));
        await Sql("UPDATE access.telegram_voice SET day=current_date-5 WHERE user_id=$1", chat.User);
        await Sweep();
        Assert.Null(await Row("used"));
    }
}

// A minimal Ogg stream of silent Opus packets.
internal static class OpusClip
{
    internal static byte[] Make(int seconds, int frames = 5)
    {
        var file = new List<byte>();
        void Page(params byte[][] packets)
        {
            var head = new byte[27];
            "OggS"u8.CopyTo(head);
            head[14] = 7;
            head[26] = (byte)packets.Length;
            file.AddRange(head);
            file.AddRange(packets.Select(p => (byte)p.Length));
            foreach (var packet in packets) file.AddRange(packet);
        }
        Page([.. "OpusHead"u8, 1, 1, 0, 0, 128, 187, 0, 0, 0, 0, 0]);
        Page([.. "OpusTags"u8, 0, 0, 0, 0, 0, 0, 0, 0]);
        // Code 3 packets of 20 ms frames, or of 60 ms frames when one second must fit in fewer bytes.
        byte[] packet = frames == 5 ? [11, 5, 0, 0] : [27, 2];
        var count = seconds * 1000 / (frames == 5 ? 100 : 120);
        foreach (var part in Enumerable.Repeat(packet, count).Chunk(200)) Page(part);
        return [.. file];
    }
}
