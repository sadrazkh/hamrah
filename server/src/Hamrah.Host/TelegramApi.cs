using System.Buffers.Binary;
using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Hamrah.Contracts;

namespace Hamrah.Host;

// One reading of the voice settings for the webhook, the worker and the startup check. Never repeats a value.
internal sealed partial record TelegramVoiceSettings
{
    [GeneratedRegex(@"^([1-9][0-9]{0,15}):[A-Za-z0-9_-]{30,200}$")]
    private static partial Regex BotToken();

    public bool Enabled { get; private init; }
    public string Address { get; private init; } = "";
    public string Token { get; private init; } = "";
    public string Provider { get; private init; } = "";
    public int DailyClips { get; private init; }
    public IReadOnlyList<string> Problems { get; private init; } = [];

    public static TelegramVoiceSettings Read(IConfiguration config)
    {
        var problems = new List<string>();
        bool On(string name)
        {
            var value = config["Telegram:" + name];
            if (!bool.TryParse(value, out var on) && !string.IsNullOrEmpty(value) && name == "VoiceEnabled")
                problems.Add("Telegram__VoiceEnabled must be true or false.");
            return on;
        }
        if (!On("VoiceEnabled")) return new() { Problems = problems };
        if (!On("Enabled") || !On("DraftsEnabled"))
            problems.Add("Telegram__VoiceEnabled also needs Telegram__Enabled and Telegram__DraftsEnabled.");
        var token = config["Telegram:BotToken"] ?? "";
        var parts = BotToken().Match(token);
        if (!parts.Success || config["Telegram:BotId"] is { Length: > 0 } bot && bot != parts.Groups[1].Value)
            problems.Add("Telegram__BotToken is missing, malformed or belongs to another bot than Telegram__BotId.");
        var address = config["Telegram:ApiBase"] is { Length: > 0 } custom ? custom : "https://api.telegram.org";
        if (!Uri.TryCreate(address, UriKind.Absolute, out var url) || url.Scheme != "https" ||
            url.UserInfo != "" || url.Query != "" || url.Fragment != "")
            problems.Add("Telegram__ApiBase must be a full HTTPS address without user, query or fragment.");
        var limit = config["Telegram:VoiceDailyClips"];
        var daily = 20;
        if (!string.IsNullOrEmpty(limit) && (!int.TryParse(limit, NumberStyles.None, CultureInfo.InvariantCulture, out daily) ||
            daily is < 1 or > 500)) problems.Add("Telegram__VoiceDailyClips must be a whole number from 1 to 500.");
        var provider = SpeechSettings.Read(config).Provider;
        if (provider == "") problems.Add("Telegram__VoiceEnabled needs a complete Speech section.");
        return problems.Count > 0 ? new() { Problems = problems } : new()
            { Enabled = true, Address = url!.AbsoluteUri.TrimEnd('/'), Token = token, Provider = provider, DailyClips = daily };
    }
}

// Every address here contains the bot token. Nothing in this class logs, and failures carry a short code only.
public sealed partial class TelegramApi(HttpClient client, IConfiguration config)
{
    public const int MaxFile = 512 * 1024;
    public const int MaxSeconds = 60;
    private readonly TelegramVoiceSettings settings = TelegramVoiceSettings.Read(config);

    // Segments never start with a dot, so the path cannot leave the bot's own file address.
    [GeneratedRegex(@"^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}){0,5}$")]
    private static partial Regex FilePath();

    public sealed class Failure(string reason) : Exception(reason);

    // Reads a voice object exactly as declared. Null covers any other container, length or size.
    public static VoiceFile? Declared(JsonElement voice)
    {
        string? Text(string name) => voice.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.String
            ? item.GetString() : null;
        int Number(string name) => voice.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.Number &&
            item.TryGetInt32(out var number) ? number : 0;
        return Text("mime_type") == "audio/ogg" && Text("file_id") is { Length: > 0 and <= 512 } id &&
            Text("file_unique_id") is { Length: > 0 and <= 128 } unique && Number("duration") is > 0 and <= MaxSeconds and var seconds &&
            Number("file_size") is > 0 and <= MaxFile and var bytes ? new(id, unique, seconds, bytes) : null;
    }

    public async Task<byte[]> Download(VoiceFile file, CancellationToken ct)
    {
        using var details = await Call("getFile", new { file_id = file.Id }, ct);
        if (details.RootElement.ValueKind != JsonValueKind.Object ||
            !details.RootElement.TryGetProperty("result", out var found) || found.ValueKind != JsonValueKind.Object ||
            !found.TryGetProperty("file_unique_id", out var unique) || unique.ToString() != file.UniqueId ||
            !found.TryGetProperty("file_path", out var path) || !FilePath().IsMatch(path.ToString()))
            throw new Failure("file_changed");
        return await Guarded(TimeSpan.FromSeconds(20), async limit =>
        {
            using var response = await client.GetAsync($"{settings.Address}/file/bot{settings.Token}/{path}",
                HttpCompletionOption.ResponseHeadersRead, limit);
            Check(response);
            if (response.Content.Headers.ContentLength > file.Bytes) throw new Failure("file_size");
            var data = new byte[file.Bytes + 1];
            await using var source = await response.Content.ReadAsStreamAsync(limit);
            var size = await source.ReadAtLeastAsync(data, data.Length, throwOnEndOfStream: false, limit);
            if (size > file.Bytes) throw new Failure("file_size");
            return data[..size];
        }, ct);
    }

    public async Task Send(long chat, string text, bool guarded, CancellationToken ct)
    {
        using var sent = await Call("sendMessage", new
            { chat_id = chat, text, protect_content = guarded, link_preview_options = new { is_disabled = true } }, ct);
    }

    private Task<JsonDocument> Call(string method, object input, CancellationToken ct) =>
        Guarded(TimeSpan.FromSeconds(10), async limit =>
        {
            using var response = await client.PostAsJsonAsync($"{settings.Address}/bot{settings.Token}/{method}", input, limit);
            Check(response);
            return JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(limit));
        }, ct);

    private static void Check(HttpResponseMessage response)
    {
        if (!response.IsSuccessStatusCode) throw new Failure("http_" + (int)response.StatusCode);
    }

    // Drops the original exception on purpose, because a future runtime might name the address in it.
    private async Task<T> Guarded<T>(TimeSpan time, Func<CancellationToken, Task<T>> action, CancellationToken ct)
    {
        if (!settings.Enabled) throw new Failure("disabled");
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(time);
        try { return await action(limit.Token); }
        catch (Exception ex) when (ex is not Failure && !ct.IsCancellationRequested)
        {
            throw new Failure(ex is OperationCanceledException ? "timeout" : ex is JsonException ? "answer" : "network");
        }
    }
}

internal static class OggOpus
{
    // Counts the audio in the Opus packets themselves. The declared duration comes from the sender.
    // Null means anything but one complete Ogg stream of Opus.
    internal static double? Seconds(ReadOnlySpan<byte> file)
    {
        long samples = 0;
        int packets = 0, size = 0;
        byte first = 0, second = 0;
        uint? stream = null;
        while (file.Length > 0)
        {
            if (file.Length < 27 || !file.StartsWith("OggS"u8) || file[4] != 0) return null;
            var serial = BinaryPrimitives.ReadUInt32LittleEndian(file[14..]);
            var segments = file[26];
            if (stream is { } known && known != serial || file.Length < 27 + segments) return null;
            stream = serial;
            var table = file.Slice(27, segments);
            var body = file[(27 + segments)..];
            if (packets == 0 && size == 0 && !body.StartsWith("OpusHead"u8)) return null;
            foreach (var length in table)
            {
                if (body.Length < length) return null;
                if (size == 0) (first, second) = (length > 0 ? body[0] : (byte)0, length > 1 ? body[1] : (byte)0);
                size += length;
                body = body[length..];
                if (length == 255) continue;
                if (++packets > 2)
                {
                    if (size == 0) return null;
                    samples += Frame(first >> 3) * ((first & 3) switch { 0 => 1, 3 => second & 63, _ => 2 });
                }
                size = 0;
            }
            file = body;
        }
        return packets > 2 && size == 0 ? samples / 48000.0 : null;
    }

    // RFC 6716 table 2, in samples at 48 kHz.
    private static int Frame(int config) => config switch
    {
        < 12 => (config & 3) switch { 0 => 480, 1 => 960, 2 => 1920, _ => 2880 },
        < 16 => (config & 1) == 0 ? 480 : 960,
        _ => 120 << (config & 3)
    };
}
