using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/telegram/mini")]
public sealed class MiniController(ITelegram links, IConfiguration config, Hamrah.Workflows.Replication replication) : ControllerBase
{
    internal static string RequireBot(IConfiguration config) =>
        FindBot(config) ?? throw new ApiFault(409, "telegram.unavailable");

    // The embedded page and its exchange share this gate, so neither exists without the other.
    internal static string? FindBot(IConfiguration config)
    {
        if (!config.GetValue<bool>("Telegram:Enabled") || !config.GetValue<bool>("Telegram:MiniEnabled") ||
            config["Telegram:BotToken"] is not { Length: >= 32 and <= 256 } token ||
            token.Split(':') is not [var id, { Length: >= 30 } key] || !id.All(char.IsAsciiDigit) ||
            id.Length == 0 || !key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
            return null;
        return token;
    }

    [HttpPost("exchange"), EnableRateLimiting("accounts"), RequestSizeLimit(32768)]
    public async Task<MiniAccess> Exchange(MiniLaunch input, CancellationToken ct)
    {
        var token = RequireBot(config);
        if (Request.QueryString.HasValue || Request.Headers.ContainsKey("Authorization") ||
            Request.Cookies.ContainsKey(Api.Cookie)) throw ApiFault.Invalid;
        var (subject, date) = Verify(input.InitData, token);
        return await links.ExchangeMini(subject, date, ct, BotId(token));
    }

    private static long BotId(string token) =>
        long.TryParse(token.AsSpan(0, token.IndexOf(':')), NumberStyles.None, CultureInfo.InvariantCulture,
            out var id) && id > 0 ? id : throw new ApiFault(409, "telegram.unavailable");

    // Testing only until docs/mini-draft-prerequisites.md has its reviewed staging evidence. Flags cannot open this.
    private (string Token, long BotId) DraftBot()
    {
        if (!HttpContext.RequestServices.GetRequiredService<IHostEnvironment>().IsEnvironment("Testing") ||
            !config.GetValue<bool>("Telegram:MiniDraftsEnabled") || !config.GetValue<bool>("Telegram:DraftsEnabled"))
            throw new ApiFault(409, "telegram.unavailable");
        var token = RequireBot(config);
        var botId = BotId(token);
        if (botId != config.GetValue<long>("Telegram:BotId")) throw new ApiFault(409, "telegram.unavailable");
        if (Request.QueryString.HasValue || Request.Headers.ContainsKey("Cookie")) throw ApiFault.Invalid;
        return (token, botId);
    }

    [HttpPost("drafts/exchange"), EnableRateLimiting("accounts"), RequestSizeLimit(32768)]
    public Task<MiniAccess> ExchangeDrafts(MiniLaunch input, CancellationToken ct)
    {
        var (token, botId) = DraftBot();
        if (Request.Headers.ContainsKey("Authorization")) throw ApiFault.Invalid;
        var (subject, date) = Verify(input.InitData, token, "hamrah_drafts");
        return links.ExchangeMini(subject, date, ct, botId, drafts: true);
    }

    private Task<object> Cards(IMiniRequest request, CancellationToken ct)
    {
        var (_, botId) = DraftBot();
        var authorization = Request.Headers.Authorization.ToString();
        const string prefix = "MiniDraft ";
        if (!authorization.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw ApiFault.Unauthorized;
        return replication.MiniDraft(links, authorization[prefix.Length..], botId,
            config.GetValue<bool>("Telegram:ConfirmationsEnabled"), request, ct);
    }

    [HttpPost("drafts/current"), RequestSizeLimit(4096)]
    public Task<object> Current(MiniWorkspace input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/capture"), RequestSizeLimit(16384)]
    public Task<object> Capture(MiniCapture input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/dismiss"), RequestSizeLimit(4096)]
    public Task<object> Dismiss(MiniDismiss input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/revise"), RequestSizeLimit(8192)]
    public Task<object> Revise(MiniRevision input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/review"), RequestSizeLimit(4096)]
    public Task<object> Review(MiniSelection input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/confirm"), RequestSizeLimit(4096)]
    public Task<object> Confirm(MiniApproval input, CancellationToken ct) => Cards(input, ct);

    [HttpPost("drafts/receipt"), RequestSizeLimit(4096)]
    public Task<object> Receipt(MiniReceipt input, CancellationToken ct) => Cards(input, ct);

    public sealed record AddLogin(string InitData, string Username, string Password, bool Confirm);

    // Independent onboarding requires a separate purpose-bound launch. Read-only Mini
    // sessions, chat text and ordinary launch data cannot authorize account changes.
    [HttpPost("add-login"), EnableRateLimiting("accounts"), RequestSizeLimit(32768)]
    public async Task<IActionResult> AddAlternative(AddLogin input, CancellationToken ct)
    {
        if (!config.GetValue<bool>("Telegram:EnrollmentEnabled")) return NotFound();
        var token = RequireBot(config);
        var botId = BotId(token);
        if (botId != config.GetValue<long>("Telegram:BotId") || !input.Confirm ||
            Request.QueryString.HasValue || Request.Headers.ContainsKey("Authorization") ||
            Request.Cookies.ContainsKey(Api.Cookie)) throw ApiFault.Invalid;
        var (subject, date) = Verify(input.InitData, token, "hamrah_add_login");
        await links.AttachTelegramLogin(botId, subject, date, new(input.Username, input.Password), ct);
        return NoContent();
    }

    private static (long Subject, long Date) Verify(string raw, string token, string? purpose = null)
    {
        if (raw is not { Length: > 0 and <= 8192 }) throw ApiFault.Unauthorized;
        var fields = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var part in raw.Split('&'))
        {
            var split = part.IndexOf('=');
            if (split <= 0) throw ApiFault.Unauthorized;
            var key = part[..split];
            var value = WebUtility.UrlDecode(part[(split + 1)..]);
            if (key.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '_') ||
                value.Any(char.IsControl) || !fields.TryAdd(key, value)) throw ApiFault.Unauthorized;
        }
        if (!fields.Remove("hash", out var hash) || hash.Length != 64 || !hash.All(char.IsAsciiHexDigit))
            throw ApiFault.Unauthorized;
        if (purpose != null ? fields.GetValueOrDefault("start_param") != purpose
            : fields.GetValueOrDefault("start_param") is "hamrah_add_login" or "hamrah_drafts") throw ApiFault.Unauthorized;
        var data = string.Join('\n', fields.Select(field => $"{field.Key}={field.Value}"));
        var secret = HMACSHA256.HashData("WebAppData"u8, Encoding.UTF8.GetBytes(token));
        var digest = HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(data));
        if (!CryptographicOperations.FixedTimeEquals(digest, Convert.FromHexString(hash)) ||
            !fields.TryGetValue("auth_date", out var stamp) ||
            !long.TryParse(stamp, NumberStyles.None, CultureInfo.InvariantCulture, out var date) ||
            !fields.TryGetValue("user", out var profile)) throw ApiFault.Unauthorized;
        try
        {
            using var user = JsonDocument.Parse(profile, new JsonDocumentOptions { AllowDuplicateProperties = false });
            var root = user.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("id", out var id) ||
                id.ValueKind != JsonValueKind.Number || !id.TryGetInt64(out var subject) ||
                subject is <= 0 or > 4503599627370495 ||
                root.TryGetProperty("is_bot", out var bot) && bot.ValueKind != JsonValueKind.False)
                throw ApiFault.Unauthorized;
            return (subject, date);
        }
        catch (JsonException) { throw ApiFault.Unauthorized; }
    }
}
