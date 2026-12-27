using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

internal sealed partial class Accounts : ITelegramVoice
{
    private static readonly TimeSpan OfferLife = TimeSpan.FromMinutes(5);
    // Longer than the download and provider timeouts together. After this a late answer is discarded.
    private static readonly TimeSpan ClaimLife = TimeSpan.FromMinutes(3);
    private static readonly TimeSpan PreviewLife = TimeSpan.FromMinutes(10);

    private static string VoiceDigest(string secret) => Digest("telegram-voice/" + secret);

    // Changes with the bot, the link, the draft consent and the provider named in the offer.
    private static string VoiceBinding(TelegramPair pair, string provider) => Digest(string.Create(CultureInfo.InvariantCulture,
        $"voice/{pair.BotId}/{pair.Subject}/{pair.LinkedAt?.UtcTicks}/{pair.DraftsEnabledAt?.UtcTicks}/{provider}"));

    // The user carries the key inside the one-time command. Each key seals exactly one value for one principal.
    private static AesGcm VoiceCipher(string secret) => new(Hash("telegram-voice-key/" + secret), 16);

    private static byte[] Seal(string secret, Guid owner, string value)
    {
        var plain = Encoding.UTF8.GetBytes(value);
        var output = new byte[28 + plain.Length];
        var nonce = output.AsSpan(0, 12);
        RandomNumberGenerator.Fill(nonce);
        using var cipher = VoiceCipher(secret);
        cipher.Encrypt(nonce, plain, output.AsSpan(28), output.AsSpan(12, 16), owner.ToByteArray());
        return output;
    }

    private static string Unseal(string secret, Guid owner, byte[] value)
    {
        var plain = new byte[value.Length - 28];
        using var cipher = VoiceCipher(secret);
        cipher.Decrypt(value.AsSpan(0, 12), value.AsSpan(28), value.AsSpan(12, 16), plain, owner.ToByteArray());
        return Encoding.UTF8.GetString(plain);
    }

    private static void Clear(TelegramVoice row)
    {
        row.State = row.SecretDigest = row.Binding = null;
        row.Sealed = null;
        row.ExpiresAt = null;
    }

    private string Set(TelegramVoice row, string state, string binding, TimeSpan life, string? value)
    {
        // Hexadecimal keeps the whole command tappable in Telegram.
        var secret = RandomNumberGenerator.GetHexString(32, lowercase: true);
        row.State = state;
        row.SecretDigest = VoiceDigest(secret);
        row.Binding = binding;
        row.Sealed = value == null ? null : Seal(secret, row.UserId, value);
        row.ExpiresAt = Now + life;
        return secret;
    }

    private bool Matches(TelegramVoice row, string state, string secret, string binding) => row.State == state &&
        row.SecretDigest == VoiceDigest(secret) && row.Binding == binding && row.ExpiresAt > Now;

    private Task<TelegramVoice?> LockVoice(Guid owner, CancellationToken ct) => db.Set<TelegramVoice>()
        .FromSql($"SELECT * FROM access.telegram_voice WHERE user_id={owner} FOR UPDATE").SingleOrDefaultAsync(ct);

    private async Task DropVoice(Guid owner, CancellationToken ct)
    {
        if (await LockVoice(owner, ct) is { } row) Clear(row);
    }

    // The daily count follows the workspace's civil day and never moves back when the zone changes.
    private async Task<TelegramVoice> CountVoice(Guid owner, string zone, CancellationToken ct)
    {
        var row = await LockVoice(owner, ct);
        if (row == null) db.Add(row = new TelegramVoice { UserId = owner });
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Now, TimeZoneInfo.FindSystemTimeZoneById(zone)).DateTime);
        if (row.Day >= today) return row;
        row.Day = today;
        row.Used = 0;
        return row;
    }

    public async Task<VoiceStep?> Offer(long subject, long message, long sent, VoiceFile? file, string provider, int daily,
        CancellationToken ct)
    {
        VoiceStep? result = null;
        await transaction.Execute(async token =>
        {
            if (await TakeMessage(subject, message, sent, drafts: true, token) is not var (owner, pair)) return;
            var row = await CountVoice(pair.UserId, owner.Zone, token);
            // Any new clip withdraws the previous offer, a running conversion and a waiting preview.
            Clear(row);
            if (file == null) result = new("unsupported", owner.Locale);
            else if (row.Used >= daily) result = new("limit", owner.Locale);
            else result = new("offered", owner.Locale, Set(row, "offered", VoiceBinding(pair, provider), OfferLife,
                JsonSerializer.Serialize(file)), file);
        }, ct);
        return result;
    }

    public async Task<VoiceStep?> Approve(long subject, long message, long sent, string secret, string provider, int daily,
        CancellationToken ct)
    {
        VoiceStep? result = null;
        await transaction.Execute(async token =>
        {
            if (await TakeMessage(subject, message, sent, drafts: true, token) is not var (owner, pair)) return;
            var row = await CountVoice(pair.UserId, owner.Zone, token);
            var binding = VoiceBinding(pair, provider);
            if (!Matches(row, "offered", secret, binding))
            {
                // A known offer with another provider or an elapsed time can never become valid again.
                if (row.State == "offered" && row.SecretDigest == VoiceDigest(secret)) Clear(row);
                result = new("stale", owner.Locale);
                return;
            }
            var file = JsonSerializer.Deserialize<VoiceFile>(Unseal(secret, pair.UserId, row.Sealed!))!;
            Clear(row);
            if (row.Used >= daily)
            {
                result = new("limit", owner.Locale);
                return;
            }
            row.Used++;
            result = new("sent", owner.Locale, Set(row, "sent", binding, ClaimLife, null), file);
        }, ct);
        return result;
    }

    public async Task<VoiceStep?> Cancel(long subject, long message, long sent, string secret, CancellationToken ct)
    {
        VoiceStep? result = null;
        await transaction.Execute(async token =>
        {
            if (await TakeMessage(subject, message, sent, drafts: true, token) is not var (owner, pair)) return;
            var row = await LockVoice(pair.UserId, token);
            var current = row?.State != null && row.SecretDigest == VoiceDigest(secret);
            if (current) Clear(row!);
            result = new(current ? "cancelled" : "stale", owner.Locale);
        }, ct);
        return result;
    }

    public async Task<bool> Pending(long subject, string secret, string provider, CancellationToken ct)
    {
        var pending = false;
        await transaction.Execute(async token =>
        {
            if (await OpenPair(subject, drafts: true, token) is not { Pair: var pair }) return;
            pending = await LockVoice(pair.UserId, token) is { } row &&
                Matches(row, "sent", secret, VoiceBinding(pair, provider));
        }, ct);
        return pending;
    }

    public async Task<VoiceStep?> Complete(long subject, string secret, string provider, string? transcript, CancellationToken ct)
    {
        VoiceStep? result = null;
        await transaction.Execute(async token =>
        {
            if (await OpenPair(subject, drafts: true, token) is not var (owner, pair)) return;
            if (await LockVoice(pair.UserId, token) is not { } row ||
                !Matches(row, "sent", secret, VoiceBinding(pair, provider))) return;
            Clear(row);
            // The provider no longer matters once its text is back.
            result = transcript == null ? new("failed", owner.Locale)
                : new("ready", owner.Locale, Set(row, "ready", VoiceBinding(pair, ""), PreviewLife, transcript));
        }, ct);
        return result;
    }

    public async Task<string?> TakeTranscript(string? secret, CancellationToken ct)
    {
        if (draftPair == null || db.Database.CurrentTransaction == null) throw new InvalidOperationException("Draft access required.");
        if (await LockVoice(draftPair.UserId, ct) is not { State: "ready" } row) return null;
        if (secret != null && !Matches(row, "ready", secret, VoiceBinding(draftPair, ""))) return null;
        // Typed text replaces the preview, so the same sentence cannot be captured twice.
        var text = secret == null ? null : Unseal(secret, row.UserId, row.Sealed!);
        Clear(row);
        return text;
    }
}

internal sealed class TelegramRetention(AccessDb db, TimeProvider clock) : ITelegramRetention
{
    // Single statements. Each command rechecks expiry itself, so this only shortens how long dead state is kept.
    public async Task Sweep(CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        await db.Set<TelegramVoice>().Where(v => v.ExpiresAt <= now).ExecuteUpdateAsync(set => set
            .SetProperty(v => v.State, (string?)null).SetProperty(v => v.SecretDigest, (string?)null)
            .SetProperty(v => v.Binding, (string?)null).SetProperty(v => v.Sealed, (byte[]?)null)
            .SetProperty(v => v.ExpiresAt, (DateTimeOffset?)null), ct);
        // Two days is past the counted civil day in every time zone.
        var idle = DateOnly.FromDateTime(now.UtcDateTime).AddDays(-2);
        await db.Set<TelegramVoice>().Where(v => v.State == null && v.Day < idle).ExecuteDeleteAsync(ct);
        // An income card holds its text and amount, so expired cards do not wait for the next message.
        await db.Database.ExecuteSqlAsync($"""
            UPDATE access.telegram_pair SET draft_cards = NULL WHERE draft_cards IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(draft_cards::jsonb) AS card
                WHERE (card->>'Expires')::timestamptz > {now})
            """, ct);
        // Abandoned enrollment offers. A returning sender already replaces a row after five minutes under the subject
        // lock, so waiting ten keeps the replay fence and never competes with that. Bound rows have an owner and stay.
        var abandoned = now.AddMinutes(-10);
        await db.Set<TelegramRegistration>().Where(r => r.UserId == null && r.ExpiresAt < abandoned).ExecuteDeleteAsync(ct);
    }
}
