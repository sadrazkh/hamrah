using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Hamrah.Contracts;
using Hamrah.Host;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class TelegramApiTests
{
    private const string Token = "424242:synthetic-token-synthetic-token-12345";

    private static Dictionary<string, string?> Settings(string? name = null, string? value = null)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Telegram:VoiceEnabled"] = "true", ["Telegram:Enabled"] = "true", ["Telegram:DraftsEnabled"] = "true",
            ["Telegram:BotId"] = "424242", ["Telegram:BotToken"] = Token, ["Speech:Enabled"] = "true",
            ["Speech:Endpoint"] = "https://speech.test/transcribe", ["Speech:Model"] = "synthetic", ["Speech:Key"] = "synthetic"
        };
        if (name != null) settings[name] = value;
        return settings;
    }

    // The production handler over a real TLS connection. Only the synthetic certificate is trusted.
    [Fact]
    public async Task FilesComeOverTlsWithoutRedirectsAndFailuresNeverNameTheAddress()
    {
        using var key = RSA.Create(2048);
        using var issued = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        using var certificate = X509CertificateLoader.LoadPkcs12(issued.Export(X509ContentType.Pfx), null);
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(k => k.Listen(IPAddress.Loopback, 0, o => o.UseHttps(certificate)));
        await using var server = builder.Build();
        var path = "voice/file_1.oga";
        var followed = false;
        server.MapPost($"/bot{Token}/getFile", () => Results.Json(new { ok = true, result = new { file_unique_id = "unique", file_path = path } }));
        server.MapGet($"/file/bot{Token}/voice/file_1.oga", () => Results.Bytes("OggS-synthetic"u8.ToArray()));
        server.MapGet($"/file/bot{Token}/voice/moved.oga", () => Results.Redirect("/elsewhere"));
        server.MapGet("/elsewhere", () => { followed = true; return Results.Ok(); });
        await server.StartAsync();

        var settings = Settings("Telegram:ApiBase", server.Urls.Single().Replace("127.0.0.1", "localhost"));
        var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        using var handler = SpeechGateway.Handler();
        using (var strict = new HttpClient(SpeechGateway.Handler()))
        {
            var refused = await Assert.ThrowsAsync<TelegramApi.Failure>(() =>
                new TelegramApi(strict, config).Download(new("file", "unique", 1, 100), default));
            Assert.Equal("network", refused.Message);
            Assert.Null(refused.InnerException);
        }
        handler.SslOptions.RemoteCertificateValidationCallback = (_, offered, _, _) =>
            offered?.GetCertHashString() == certificate.GetCertHashString();
        using var client = new HttpClient(handler);
        var telegram = new TelegramApi(client, config);
        var file = new VoiceFile("file", "unique", 1, 14);
        Assert.Equal("OggS-synthetic"u8.ToArray(), await telegram.Download(file, default));
        async Task<string> Fails(VoiceFile clip) =>
            (await Assert.ThrowsAsync<TelegramApi.Failure>(() => telegram.Download(clip, default))).ToString();
        Assert.Contains("file_size", await Fails(file with { Bytes = 13 }));
        Assert.Contains("file_changed", await Fails(file with { UniqueId = "other" }));
        path = "voice/moved.oga";
        var error = await Fails(file);
        Assert.Contains("http_302", error);
        Assert.DoesNotContain("synthetic-token", error);
        Assert.False(followed);
    }

    [Theory]
    [InlineData("Telegram:VoiceEnabled", "yes", "Telegram__VoiceEnabled")]
    [InlineData("Telegram:Enabled", "false", "Telegram__Enabled")]
    [InlineData("Telegram:DraftsEnabled", null, "Telegram__DraftsEnabled")]
    [InlineData("Telegram:BotToken", null, "Telegram__BotToken")]
    [InlineData("Telegram:BotToken", "secret-value", "Telegram__BotToken")]
    [InlineData("Telegram:BotId", "7", "Telegram__BotToken")]
    [InlineData("Telegram:ApiBase", "http://telegram.test", "Telegram__ApiBase")]
    [InlineData("Telegram:ApiBase", "https://user:secret-value@telegram.test", "Telegram__ApiBase")]
    [InlineData("Telegram:VoiceDailyClips", "0", "Telegram__VoiceDailyClips")]
    [InlineData("Telegram:VoiceDailyClips", "-5", "Telegram__VoiceDailyClips")]
    [InlineData("Speech:Enabled", "false", "Speech section")]
    public async Task IncompleteVoiceSettingsKeepOnlyVoiceOff(string name, string? value, string expected)
    {
        var log = new PipelineHost.ErrorLog();
        await using var app = await PipelineHost.Start("Testing", Settings(name, value), log: log);
        using var http = new HttpClient();
        Assert.Equal(HttpStatusCode.NoContent, (await http.GetAsync(app.Urls.Single() + "/health/ready")).StatusCode);
        var error = Assert.Single(log.Errors);
        Assert.Contains(expected, error);
        Assert.DoesNotContain("secret-value", error);
        Assert.DoesNotContain(Token, error);
    }

    [Fact]
    public async Task CompleteOrUnusedVoiceSettingsAreSilent()
    {
        var log = new PipelineHost.ErrorLog();
        await using (await PipelineHost.Start("Testing", Settings(), log: log)) { }
        await using (await PipelineHost.Start("Testing", new() { ["Telegram:ApiBase"] = "unused" }, log: log)) { }
        Assert.Empty(log.Errors);
    }
}
