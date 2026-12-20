using System.Net.Http.Headers;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

public sealed record VoiceClip(string Provider, bool AllowExternalProcessing, string Locale, string Format, byte[] Audio);

[ApiController, Route("v1/assistant/transcribe"), EnableRateLimiting("accounts")]
public sealed class TranscriptionController(IAccounts accounts, IConfiguration config) : ControllerBase
{
    private static readonly HttpClient Client = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5)
    }) { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 32768 };

    [HttpGet]
    public async Task<object> Provider(CancellationToken ct)
    {
        await accounts.Check(await HttpContext.Credentials(), ct);
        return new { provider = new SpeechGateway(Client, config).Provider };
    }

    [HttpPost]
    public async Task<object> Transcribe(VoiceClip input, CancellationToken ct)
    {
        try
        {
            await accounts.Check(await HttpContext.Credentials(), ct);
            return new { text = await new SpeechGateway(Client, config).Read(input, ct) };
        }
        finally { if (input.Audio != null) Array.Clear(input.Audio); }
    }
}

public sealed class SpeechGateway(HttpClient client, IConfiguration config)
{
    private readonly string? key = config["Speech:Key"];
    private readonly string? model = config["Speech:Model"];
    private readonly Uri? endpoint = config.GetValue<bool>("Speech:Enabled") &&
        Uri.TryCreate(config["Speech:Endpoint"], UriKind.Absolute, out var url) &&
        url.Scheme == "https" && url.UserInfo == "" && url.Query == "" && url.Fragment == "" ? url : null;

    public string Provider => string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(model)
        ? "" : endpoint?.Authority ?? "";

    public async Task<string> Read(VoiceClip input, CancellationToken ct)
    {
        if (!input.AllowExternalProcessing) throw ApiFault.Forbidden;
        if (Provider == "" || input.Provider != Provider) throw new ApiFault(409, "voice.unavailable");
        if (input.Locale is not ("fa-IR" or "en") || input.Audio is not { Length: >= 12 and <= 180000 } ||
            !Header(input.Audio, input.Format)) throw ApiFault.Invalid;

        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(input.Audio);
        file.Headers.ContentType = new MediaTypeHeaderValue("audio/" + input.Format);
        form.Add(file, "file", "clip." + input.Format);
        form.Add(new StringContent(model!), "model");
        form.Add(new StringContent(input.Locale == "en" ? "en" : "fa"), "language");
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint) { Content = form };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        try
        {
            using var response = await client.SendAsync(request, ct);
            response.EnsureSuccessStatusCode();
            using var data = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            var text = data.RootElement.GetProperty("text").GetString()?.Trim();
            if (string.IsNullOrWhiteSpace(text) || text.Length > 2000 || text.Any(char.IsControl))
                throw new ApiFault(422, "voice.rephrase");
            return text;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested &&
            ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException or OperationCanceledException)
        {
            throw new ApiFault(503, "voice.unavailable");
        }
    }

    private static bool Header(ReadOnlySpan<byte> audio, string format) => format switch
    {
        "wav" => audio.StartsWith("RIFF"u8) && audio[8..].StartsWith("WAVE"u8),
        "webm" => audio[..4].SequenceEqual(new byte[] { 26, 69, 223, 163 }),
        "mp4" => audio[4..].StartsWith("ftyp"u8),
        _ => false
    };
}
