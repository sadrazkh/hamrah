using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.RegularExpressions;
using Hamrah.Contracts;
using Hamrah.Host;
using Hamrah.Host.Controllers;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class SpeechTests
{
    private const string Router = "https://openrouter.ai/api/v1/audio/transcriptions";

    private sealed class Stub : HttpMessageHandler
    {
        public int Calls;
        public string Answer = "  سلام ";
        public Uri? Address;
        public string? Authorization, Body, Type;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            Calls++;
            Address = req.RequestUri;
            Authorization = req.Headers.Authorization?.ToString();
            Type = req.Content!.Headers.ContentType!.ToString();
            Body = Encoding.UTF8.GetString(await req.Content.ReadAsByteArrayAsync(ct));
            // The documented reply of all three providers carries text beside usage details.
            return new HttpResponseMessage(HttpStatusCode.OK)
                { Content = JsonContent.Create(new { text = Answer, usage = new { seconds = 3 } }) };
        }

        public (string Name, string File, string Type, string Value)[] Parts() => [.. Regex.Matches(Body!,
                "--\\S+\r\n((?:[^\r\n]+\r\n)+)\r\n(.*?)(?=\r\n--)", RegexOptions.Singleline).Select(m => (
            Regex.Match(m.Groups[1].Value, "form-data; name=\"([^\"]+)\"").Groups[1].Value,
            Regex.Match(m.Groups[1].Value, "; filename=\"([^\"]+)\"\r\n").Groups[1].Value,
            Regex.Match(m.Groups[1].Value, "Content-Type: (\\S+)").Groups[1].Value, m.Groups[2].Value))];
    }

    private static IConfiguration Config(params (string Name, string Value)[] settings)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        config["Speech:Enabled"] = "true";
        config["Speech:Model"] = config["Speech:Key"] = "synthetic";
        config["Speech:Endpoint"] = "https://example.invalid/v1/audio/transcriptions";
        foreach (var (name, value) in settings) config["Speech:" + name] = value;
        return config;
    }

    private static byte[] Clip(string format) => format switch
    {
        "wav" => "RIFF0000WAVE"u8.ToArray(), "webm" => [26, 69, 223, 163, 0, 0, 0, 0, 0, 0, 0, 0],
        "mp4" => "0000ftypM4A "u8.ToArray(), _ => "OggS00000000"u8.ToArray()
    };

    [Fact]
    public async Task OnlyValidApprovedVoiceGoesToConfiguredProvider()
    {
        var stub = new Stub();
        using var client = new HttpClient(stub);
        var clip = new VoiceClip("example.invalid", true, "fa-IR", "wav", Clip("wav"));
        await Assert.ThrowsAsync<ApiFault>(() =>
            new SpeechGateway(client, new ConfigurationBuilder().AddInMemoryCollection().Build()).Read(clip, default));
        var service = new SpeechGateway(client, Config());
        foreach (var bad in new[] { clip with { Provider = "different" }, clip with { AllowExternalProcessing = false },
            clip with { Audio = new byte[180001] }, clip with { Format = "mp4" }, clip with { Format = "ogg" },
            clip with { Format = "OGG", Audio = Clip("ogg") }, clip with { Format = "flac" }, clip with { Locale = "xx" } })
            await Assert.ThrowsAsync<ApiFault>(() => service.Read(bad, default));
        Assert.Equal(0, stub.Calls);
        Assert.Equal("سلام", await service.Read(clip, default));
        Assert.Equal(1, stub.Calls);
    }

    // The request shapes of docs/90-online-voice.md. Providers infer the container from the file name.
    [Theory]
    [InlineData(Router, "elevenlabs/scribe-v2", null, "ogg", "clip.ogg", "audio/ogg")]
    [InlineData("https://api.openai.com/v1/audio/transcriptions", "gpt-transcribe", "languages[]", "mp4", "clip.m4a", "audio/mp4")]
    [InlineData("https://api.groq.com/openai/v1/audio/transcriptions", "whisper-large-v3", "language", "webm", "clip.webm", "audio/webm")]
    [InlineData("https://example.invalid/transcribe", "synthetic", "language_code", "wav", "clip.wav", "audio/wav")]
    public async Task EachProviderReceivesTheDocumentedMultipartFields(string endpoint, string model, string? field,
        string format, string file, string type)
    {
        var stub = new Stub();
        using var client = new HttpClient(stub);
        var config = Config(("Endpoint", endpoint), ("Model", model), ("Key", "synthetic-key"), ("Prompt", "همراه، تومان"));
        config["Speech:LanguageField"] = field;
        var service = new SpeechGateway(client, config);
        await service.Read(new(service.Provider, true, "fa-IR", format, Clip(format)), default);
        Assert.Equal(new Uri(endpoint), stub.Address);
        Assert.Equal("Bearer synthetic-key", stub.Authorization);
        Assert.Matches("^multipart/form-data; boundary=[0-9a-f]{32}$", stub.Type!);
        var parts = stub.Parts();
        Assert.Equal(("file", file, type), (parts[0].Name, parts[0].File, parts[0].Type));
        Assert.Equal([("model", "", "", model), (field ?? "language", "", "", "fa"), ("prompt", "", "", "همراه، تومان")], parts[1..]);
    }

    [Fact]
    public async Task TheUserSeesAndApprovesTheRealProviderAndItsRouter()
    {
        var stub = new Stub();
        using var client = new HttpClient(stub);
        var service = new SpeechGateway(client, Config(("Endpoint", Router), ("ProviderName", "ElevenLabs")));
        Assert.Equal("ElevenLabs (openrouter.ai)", service.Provider);
        var clip = new VoiceClip(service.Provider, true, "en", "wav", Clip("wav"));
        // Released clients echo the whole value. Consent to the router alone is not consent to the named processor.
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiFault>(() => service.Read(clip with { Provider = "openrouter.ai" }, default))).Status);
        Assert.Equal(0, stub.Calls);
        await service.Read(clip, default);
        Assert.Equal(1, stub.Calls);
        Assert.DoesNotContain("prompt", stub.Parts().Select(p => p.Name));
        Assert.Equal("openrouter.ai", new SpeechGateway(client, Config(("Endpoint", Router))).Provider);
    }

    [Theory]
    [InlineData("fa-IR", " فردا ساعت نه و نیم\r\n\tجلسه دارم\n", "فردا ساعت ۹:۳۰ جلسه دارم")]
    [InlineData("fa-IR", "دویست و پنجاه هزار تومان\nقهوه خریدم", "۲۵۰٬۰۰۰ تومان قهوه خریدم")]
    [InlineData("en", "ساعت نه\nCall Sara", "ساعت نه Call Sara")]
    public async Task ReadableTranscriptsBecomeOneLineWithCertainPersianNumbers(string locale, string answer, string expected)
    {
        var stub = new Stub { Answer = answer };
        using var client = new HttpClient(stub);
        var clip = new VoiceClip("example.invalid", true, locale, "wav", Clip("wav"));
        Assert.Equal(expected, await new SpeechGateway(client, Config()).Read(clip, default));
    }

    [Theory]
    [InlineData("Enabled", "yes")]
    [InlineData("Endpoint", "")]
    [InlineData("Endpoint", "http://example.invalid/transcribe")]
    [InlineData("Endpoint", "https://user:secret-value@example.invalid/transcribe")]
    [InlineData("Endpoint", "https://example.invalid/transcribe?key=secret-value")]
    [InlineData("Model", "")]
    [InlineData("Key", "")]
    [InlineData("Key", "secret-value\n")]
    [InlineData("LanguageField", "languages[0]")]
    [InlineData("LanguageField", "lang\"; name=\"x")]
    [InlineData("LanguageField", "file")]
    [InlineData("Prompt", "two\nlines")]
    [InlineData("ProviderName", "Eleven\u202eLabs")]
    [InlineData("ProviderName", "ElevenLabs (safe)")]
    public async Task AHalfConfiguredSpeechSectionIsNamedOnceAndNeverBreaksTheHost(string setting, string value)
    {
        var log = new PipelineHost.ErrorLog();
        var settings = Config((setting, value)).AsEnumerable().ToDictionary(p => p.Key, p => p.Value);
        await using var app = await PipelineHost.Start("Testing", settings, log: log);
        using var http = new HttpClient();
        Assert.Equal(HttpStatusCode.NoContent, (await http.GetAsync(app.Urls.Single() + "/health/ready")).StatusCode);
        var error = Assert.Single(log.Errors);
        Assert.Contains("Speech__" + setting, error);
        Assert.DoesNotContain("secret-value", error);
        Assert.Equal("", new SpeechGateway(http, app.Configuration).Provider);
    }

    [Fact]
    public async Task DisabledSpeechIsSilentEvenWithLeftoverValues()
    {
        var log = new PipelineHost.ErrorLog();
        await using var app = await PipelineHost.Start("Testing",
            new() { ["Speech:Enabled"] = "false", ["Speech:Endpoint"] = "unused" }, log: log);
        Assert.Empty(log.Errors);
    }
}
