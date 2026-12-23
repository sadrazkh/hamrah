using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/telegram")]
public sealed class TelegramController(ITelegram links, IConfiguration config, Hamrah.Workflows.RegisteredReads reads,
    Hamrah.Workflows.Replication replication, IWebHostEnvironment environment) : ControllerBase
{
    private string? Bot => config["Telegram:Username"];
    private string? Secret => config["Telegram:WebhookSecret"];
    private bool DraftsEnabled => Enabled && config.GetValue<bool>("Telegram:DraftsEnabled");
    private bool Enabled => config.GetValue<bool>("Telegram:Enabled") &&
        Bot is { Length: >= 5 and <= 32 } name && name.EndsWith("bot", StringComparison.OrdinalIgnoreCase) &&
        name.All(c => char.IsAsciiLetterOrDigit(c) || c == '_') &&
        Secret is { Length: >= 32 and <= 256 } key && key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    private bool EnrollmentBot(out long botId)
    {
        if (!long.TryParse(config["Telegram:BotId"], System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out botId) ||
            botId is <= 0 or > 4503599627370495 || !environment.IsEnvironment("Testing") ||
            !config.GetValue<bool>("Telegram:EnrollmentEnabled")) return false;

        // A webhook deployment only needs the webhook secret. A co-hosted Mini App
        // must never enroll subjects for a different configured bot.
        return config["Telegram:BotToken"] is not { } token ||
            token.Length <= 256 && token.Split(':') is [var id, { Length: >= 30 } key] &&
            id == botId.ToString(System.Globalization.CultureInfo.InvariantCulture) &&
            key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');
    }

    [HttpGet("link"), EnableRateLimiting("accounts")]
    public async Task<object> Status(CancellationToken ct)
    {
        var state = await links.Status(await HttpContext.Credentials(), ct);
        return new { state.Subject, state.Linked, state.Today, state.Drafts, enabled = Enabled, draftsAvailable = DraftsEnabled };
    }

    [HttpPost("start"), EnableRateLimiting("accounts")]
    public async Task<object> Start(CancellationToken ct)
    {
        if (!Enabled) throw new ApiFault(409, "telegram.unavailable");
        var nonce = await links.Start(await HttpContext.Credentials(), ct);
        return new { bot = Bot, nonce };
    }

    [HttpPost("confirm"), EnableRateLimiting("accounts")]
    public async Task<IActionResult> Confirm(TelegramProof input, CancellationToken ct)
    {
        if (!Enabled) throw new ApiFault(409, "telegram.unavailable");
        await links.Confirm(await HttpContext.Credentials(), input, ct);
        return NoContent();
    }

    [HttpPost("disconnect"), EnableRateLimiting("accounts")]
    public async Task<IActionResult> Disconnect(TelegramDisconnect input, CancellationToken ct)
    {
        await links.Disconnect(await HttpContext.Credentials(), input, ct);
        return NoContent();
    }

    [HttpPost("today"), EnableRateLimiting("accounts")]
    public async Task<IActionResult> Today(TelegramConsent consent, CancellationToken ct)
    {
        if (consent.Enabled && !Enabled) throw new ApiFault(409, "telegram.unavailable");
        await links.SetToday(await HttpContext.Credentials(), consent, ct);
        return NoContent();
    }

    [HttpPost("drafts"), EnableRateLimiting("accounts")]
    public async Task<IActionResult> Drafts(TelegramConsent consent, CancellationToken ct)
    {
        if (consent.Enabled && !DraftsEnabled) throw new ApiFault(409, "telegram.unavailable");
        await links.SetDrafts(await HttpContext.Credentials(), consent, ct);
        return NoContent();
    }

    [HttpPost("webhook"), RequestSizeLimit(32768)]
    public async Task<IActionResult> Webhook([FromBody] JsonElement update, CancellationToken ct)
    {
        if (!Enabled || !Request.Headers.TryGetValue("X-Telegram-Bot-Api-Secret-Token", out var header) ||
            header.Count != 1 || !CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(header.ToString()), Encoding.UTF8.GetBytes(Secret!))) return ForbidWebhook();

        static JsonElement Get(JsonElement source, string key) =>
            source.ValueKind == JsonValueKind.Object && source.TryGetProperty(key, out var item) ? item : default;
        static long Id(JsonElement source) => Get(source, "id") is { ValueKind: JsonValueKind.Number } item &&
            item.TryGetInt64(out var id) ? id : 0;
        var msg = Get(update, "message");
        var sender = Get(msg, "from");
        var chat = Get(msg, "chat");
        var subject = Id(sender);
        if (subject is <= 0 or > 4503599627370495 || Id(chat) != subject || Get(chat, "type").ToString() != "private" ||
            Get(sender, "is_bot").ValueKind != JsonValueKind.False ||
            Get(msg, "business_connection_id").ValueKind != JsonValueKind.Undefined ||
            Get(msg, "sender_chat").ValueKind != JsonValueKind.Undefined ||
            msg.EnumerateObject().Any(p => p.Name.StartsWith("forward_", StringComparison.Ordinal)) ||
            Get(msg, "is_automatic_forward").ValueKind != JsonValueKind.Undefined ||
            Get(msg, "via_bot").ValueKind != JsonValueKind.Undefined) return NoContent();
        var clip = Get(msg, "voice");
        var text = clip.ValueKind != JsonValueKind.Undefined ? "" : Get(msg, "text") is { ValueKind: JsonValueKind.String } typed
            ? typed.GetString()! : null;
        if (text == null) return NoContent();
        if (text.StartsWith("/start ", StringComparison.Ordinal))
        {
            var code = await links.Claim(text[7..], subject, ct);
            return code == null ? NoContent() : Reply(
                $"کد اتصال همراه را فقط در حساب خودتان وارد کنید. هرگز این کد را نفرستید.\nOnly enter this in your own Hamrah account. Never share it.\nID {subject}\n{code}");
        }
        if (Get(msg, "message_id") is not { ValueKind: JsonValueKind.Number } mid || !mid.TryGetInt64(out var messageId) ||
            Get(msg, "date") is not { ValueKind: JsonValueKind.Number } date || !date.TryGetInt64(out var sent))
            return NoContent();
        if (clip.ValueKind != JsonValueKind.Undefined || IsVoiceCommand(text))
        {
            var voice = TelegramVoiceSettings.Read(config);
            if (!DraftsEnabled || !voice.Enabled) return NoContent();
            // A preview becomes ordinary typed text, so it falls through to the draft flow below.
            if (!text.StartsWith("/capture_", StringComparison.Ordinal))
                return await Voice(voice, clip, text, subject, messageId, sent, ct) is not { } step ? NoContent()
                    : step.State == "busy" ? StatusCode(503) : Reply(VoiceText.Render(step, voice.Provider));
        }
        if (text == "/start" || text.StartsWith("/accept", StringComparison.Ordinal) ||
            text.StartsWith("/decline", StringComparison.Ordinal))
        {
            if (!EnrollmentBot(out var botId) || messageId <= 0 ||
                Get(update, "update_id") is not { ValueKind: JsonValueKind.Number } number ||
                !number.TryGetInt64(out var updateId) || updateId <= 0) return NoContent();
            var language = Get(sender, "language_code");
            var locale = language.ValueKind != JsonValueKind.String ||
                language.GetString()!.Split('-')[0].Equals("fa", StringComparison.OrdinalIgnoreCase) ? "fa-IR" : "en";
            // Delivery must see committed enrollment and any intervening suspension.
            await using var send = HttpContext.RequestServices.CreateAsyncScope();
            var delivery = send.ServiceProvider.GetRequiredService<ITelegram>();
            var reply = await Hamrah.Workflows.TelegramEnrollmentFlow.Handle(
                links, delivery, botId, subject, updateId, sent, text, locale, ct);
            return reply == null ? NoContent() : Reply(reply);
        }
        var response = text is "/today" or "امروز" ? await reads.TelegramToday(links, subject, messageId, sent, ct)
            : DraftsEnabled ? await replication.TelegramDraft(links, subject, messageId, sent, text,
                config.GetValue<bool>("Telegram:ConfirmationsEnabled"), ct) : null;
        return response == null ? NoContent() : Reply(response);

        IActionResult Reply(string message) => Ok(new
            { method = "sendMessage", chat_id = subject, text = message, protect_content = true, link_preview_options = new { is_disabled = true } });
    }

    private static bool IsVoiceCommand(string text) => text.StartsWith("/send_", StringComparison.Ordinal) ||
        text.StartsWith("/cancel_", StringComparison.Ordinal) || text.StartsWith("/capture_", StringComparison.Ordinal);

    private async Task<VoiceStep?> Voice(TelegramVoiceSettings settings, JsonElement clip, string text, long subject,
        long message, long sent, CancellationToken ct)
    {
        var voices = HttpContext.RequestServices.GetRequiredService<ITelegramVoice>();
        if (clip.ValueKind != JsonValueKind.Undefined)
            return await voices.Offer(subject, message, sent, clip.ValueKind == JsonValueKind.Object ? TelegramApi.Declared(clip) : null,
                settings.Provider, settings.DailyClips, ct);
        var secret = text[(text.IndexOf('_') + 1)..];
        if (text.StartsWith("/cancel_", StringComparison.Ordinal)) return await voices.Cancel(subject, message, sent, secret, ct);
        var queue = HttpContext.RequestServices.GetRequiredService<VoiceQueue>();
        // Telegram repeats an unsuccessful delivery. Nothing has been claimed or paid at this point.
        if (!queue.Reserve()) return new("busy", "");
        var queued = false;
        try
        {
            var step = await voices.Approve(subject, message, sent, secret, settings.Provider, settings.DailyClips, ct);
            if (step is { State: "sent", File: { } file })
            {
                queue.Add(new(subject, step.Token!, settings.Provider, step.Locale, file));
                queued = true;
            }
            return step;
        }
        finally { if (!queued) queue.Release(); }
    }

    private static IActionResult ForbidWebhook() => new StatusCodeResult(403);
}
