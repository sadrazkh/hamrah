using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Hamrah.Assistant;
using Hamrah.Contracts;

namespace Hamrah.Host;

// One reading of the Speech section, shared by the gateway, the name shown to the user and the startup check.
// Problems name a setting and the remedy, never a value.
internal sealed partial record SpeechSettings
{
    [GeneratedRegex(@"^[a-z][a-z0-9_]{0,39}(\[\])?$")]
    private static partial Regex FieldName();
    [GeneratedRegex(@"^[\p{L}\p{Nd}]([\p{L}\p{Nd} .&-]{0,58}[\p{L}\p{Nd}])?$")]
    private static partial Regex DisplayName();
    private static readonly string[] reserved = ["file", "model", "prompt"];

    public bool Enabled { get; private init; }
    public Uri? Endpoint { get; private init; }
    public string Key { get; private init; } = "";
    public string Model { get; private init; } = "";
    public string LanguageField { get; private init; } = "language";
    public string? Prompt { get; private init; }
    public IReadOnlyList<string> Problems { get; private init; } = [];

    // Shown before consent and echoed by the client. A router address alone would hide who hears the clip.
    public string Provider { get; private init; } = "";

    public static SpeechSettings Read(IConfiguration config)
    {
        var problems = new List<string>();
        var flag = config["Speech:Enabled"];
        if (!bool.TryParse(flag, out var enabled) && !string.IsNullOrEmpty(flag))
            problems.Add("Speech__Enabled must be true or false.");
        if (!enabled) return new() { Problems = problems };

        var endpoint = Uri.TryCreate(config["Speech:Endpoint"], UriKind.Absolute, out var url) && url.Scheme == "https" &&
            url.UserInfo == "" && url.Query == "" && url.Fragment == "" ? url : null;
        if (endpoint == null) problems.Add("Speech__Endpoint must be a full HTTPS address without user, query or fragment.");
        var model = config["Speech:Model"];
        if (string.IsNullOrWhiteSpace(model) || model.Length > 200 || model.Any(char.IsControl))
            problems.Add("Speech__Model is missing or unusable.");
        var key = config["Speech:Key"];
        if (string.IsNullOrEmpty(key) || !key.All(c => c is > ' ' and <= '~'))
            problems.Add("Speech__Key is missing or contains spaces, line breaks or other unusable characters.");
        var field = config["Speech:LanguageField"] is { Length: > 0 } custom ? custom : "language";
        if (!FieldName().IsMatch(field) || reserved.Contains(field))
            problems.Add("Speech__LanguageField must be a form field name such as language, languages[] or language_code.");
        var prompt = config["Speech:Prompt"] is { Length: > 0 } bias ? bias : null;
        if (prompt != null && (prompt.Length > 600 || prompt.Any(char.IsControl)))
            problems.Add("Speech__Prompt must be one line of at most 600 characters.");
        var name = config["Speech:ProviderName"] is { Length: > 0 } label ? label : null;
        if (name != null && !DisplayName().IsMatch(name))
            problems.Add("Speech__ProviderName must be a plain name of at most 60 letters, digits and spaces.");
        return new()
        {
            Enabled = true, Endpoint = endpoint, Key = key ?? "", Model = model ?? "", LanguageField = field, Prompt = prompt,
            Problems = problems,
            Provider = problems.Count > 0 ? "" : name == null ? endpoint!.Authority : $"{name} ({endpoint!.Authority})"
        };
    }
}

public sealed class SpeechGateway(HttpClient client, IConfiguration config, ILogger<SpeechGateway>? log = null)
{
    // The browser and Android routes stay inside the 262144-byte request limit after base64.
    private const int MaxClip = 180000;
    private readonly SpeechSettings settings = SpeechSettings.Read(config);

    public string Provider => settings.Provider;

    // No redirects or cookies. Without a propagator the handler creates no trace activity carrying the address.
    public static SocketsHttpHandler Handler() => new()
    {
        AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectTimeout = TimeSpan.FromSeconds(10), ActivityHeadersPropagator = null
    };

    public Task<string> Read(Controllers.VoiceClip input, CancellationToken ct)
    {
        if (!input.AllowExternalProcessing) throw ApiFault.Forbidden;
        if (Provider == "" || input.Provider != Provider) throw new ApiFault(409, "voice.unavailable");
        if (input.Locale is not ("fa-IR" or "en") || input.Audio is not { Length: >= 12 and <= MaxClip } ||
            Part(input.Audio, input.Format) is not var (name, type)) throw ApiFault.Invalid;
        return Send(input.Audio, name, type, input.Locale, TimeSpan.FromSeconds(15), ct);
    }

    // A clip the person approved in the private bot. The webhook has already answered, so a slow provider gets longer.
    public Task<string> ReadTelegram(string provider, byte[] audio, string locale, CancellationToken ct)
    {
        if (Provider == "" || provider != Provider) throw new ApiFault(409, "voice.unavailable");
        if (audio.Length > TelegramApi.MaxFile || Part(audio, "ogg") is not var (name, type) ||
            OggOpus.Seconds(audio) is not (> 0 and < TelegramApi.MaxSeconds + 1)) throw ApiFault.Invalid;
        return Send(audio, name, type, locale == "en" ? "en" : "fa-IR", TimeSpan.FromSeconds(45), ct);
    }

    private async Task<string> Send(byte[] audio, string name, string type, string locale, TimeSpan limit, CancellationToken ct)
    {
        var boundary = Guid.NewGuid().ToString("N");
        using var form = new MultipartFormDataContent(boundary);
        // Browser-style headers. Some form parsers refuse the unquoted names and boundary .NET writes by default.
        form.Headers.ContentType = MediaTypeHeaderValue.Parse("multipart/form-data; boundary=" + boundary);
        void Add(HttpContent part, string field, string? file = null, string? media = null)
        {
            part.Headers.ContentType = media == null ? null : new MediaTypeHeaderValue(media);
            part.Headers.ContentDisposition = new ContentDispositionHeaderValue("form-data")
                { Name = $"\"{field}\"", FileName = file == null ? null : $"\"{file}\"" };
            form.Add(part);
        }
        Add(new ByteArrayContent(audio), "file", name, type);
        Add(new StringContent(settings.Model), "model");
        Add(new StringContent(locale == "en" ? "en" : "fa"), settings.LanguageField);
        if (settings.Prompt != null) Add(new StringContent(settings.Prompt), "prompt");
        using var request = new HttpRequestMessage(HttpMethod.Post, settings.Endpoint) { Content = form };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.Key);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(limit);
        try
        {
            using var response = await client.SendAsync(request, timeout.Token);
            if (!response.IsSuccessStatusCode)
                throw new HttpRequestException(null, null, response.StatusCode);
            using var data = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(timeout.Token));
            return Text(data.RootElement.GetProperty("text").GetString(), locale);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested &&
            ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException or OperationCanceledException)
        {
            // The number or the kind is enough for an operator. Provider text can repeat the transcript.
            log?.LogWarning("Speech provider failed ({Reason})", ex is HttpRequestException { StatusCode: { } status }
                ? ((int)status).ToString(System.Globalization.CultureInfo.InvariantCulture) : ex.GetType().Name);
            throw new ApiFault(503, "voice.unavailable");
        }
    }

    // Line breaks and tabs in an ordinary answer become single spaces. Any other control character is refused.
    private static string Text(string? answer, string locale)
    {
        var text = string.Join(' ', (answer ?? "").Split(['\r', '\n', '\t'],
            StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        if (locale == "fa-IR" && text.Length <= 2000) text = SpokenNumbers.Rewrite(text);
        if (text.Length is 0 or > 2000 || text.Any(char.IsControl)) throw new ApiFault(422, "voice.rephrase");
        return text;
    }

    // Providers infer the container from the file name, so the name and type must agree with the bytes.
    private static (string Name, string Type)? Part(ReadOnlySpan<byte> audio, string format) => format switch
    {
        "wav" when audio.StartsWith("RIFF"u8) && audio[8..].StartsWith("WAVE"u8) => ("clip.wav", "audio/wav"),
        "webm" when audio.StartsWith((ReadOnlySpan<byte>)[26, 69, 223, 163]) => ("clip.webm", "audio/webm"),
        "mp4" when audio[4..].StartsWith("ftyp"u8) => ("clip.m4a", "audio/mp4"),
        "ogg" when audio.StartsWith("OggS"u8) => ("clip.ogg", "audio/ogg"),
        _ => null
    };
}
