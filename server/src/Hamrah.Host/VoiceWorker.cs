using System.Threading.Channels;
using Hamrah.Contracts;

namespace Hamrah.Host;

internal sealed record ApprovedClip(long Subject, string Secret, string Provider, string Locale, VoiceFile File);

// Work already approved and claimed in the database. A restart drops it, the claim expires and the user sends a new clip.
// Keeping it durable would mean storing readable file references and could pay for the same clip twice.
public sealed class VoiceQueue
{
    private const int Capacity = 32;
    private readonly SemaphoreSlim slots = new(Capacity);
    private readonly Channel<ApprovedClip> clips = Channel.CreateUnbounded<ApprovedClip>();

    public int Active => Capacity - slots.CurrentCount;
    // Taken before the claim, so a busy host never uses up an approval.
    internal bool Reserve() => slots.Wait(0);
    internal void Release() => slots.Release();
    internal void Add(ApprovedClip clip) => clips.Writer.TryWrite(clip);
    internal IAsyncEnumerable<ApprovedClip> All(CancellationToken ct) => clips.Reader.ReadAllAsync(ct);
}

internal sealed class VoiceWorker(VoiceQueue queue, IServiceScopeFactory scopes, ILogger<VoiceWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Parallel.ForEachAsync(queue.All(stoppingToken),
                new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = stoppingToken }, async (clip, ct) =>
                {
                    try { await Convert(clip, ct); }
                    catch (Exception ex) when (!ct.IsCancellationRequested)
                    {
                        // A code or a type name. Messages could describe the clip, the person or an address.
                        log.LogWarning("Telegram voice reply failed ({Reason})",
                            ex is TelegramApi.Failure ? ex.Message : ex.GetType().Name);
                    }
                    finally { queue.Release(); }
                });
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    // Each step opens and closes its own transaction. None is open while Telegram or the provider answers.
    private async Task<T> Voice<T>(Func<ITelegramVoice, Task<T>> step)
    {
        await using var scope = scopes.CreateAsyncScope();
        return await step(scope.ServiceProvider.GetRequiredService<ITelegramVoice>());
    }

    private async Task Convert(ApprovedClip clip, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var telegram = scope.ServiceProvider.GetRequiredService<TelegramApi>();
        string? text = null;
        try
        {
            var audio = await telegram.Download(clip.File, ct);
            try
            {
                // Withdrawal between approval and this moment must stop the upload.
                if (!await Voice(v => v.Pending(clip.Subject, clip.Secret, clip.Provider, ct))) return;
                text = await scope.ServiceProvider.GetRequiredService<SpeechGateway>()
                    .ReadTelegram(clip.Provider, audio, clip.Locale, ct);
            }
            finally { Array.Clear(audio); }
        }
        catch (Exception ex) when (ex is TelegramApi.Failure or ApiFault)
        {
            log.LogWarning("Telegram voice clip failed ({Reason})", ex is ApiFault fault ? fault.Code : ex.Message);
        }
        if (await Voice(v => v.Complete(clip.Subject, clip.Secret, clip.Provider, text, ct)) is not { } step) return;
        var message = VoiceText.Render(step, clip.Provider, text);
        // The preview is the user's own text and must stay easy to copy and correct.
        try { await telegram.Send(clip.Subject, message, guarded: text == null, ct); }
        catch (TelegramApi.Failure)
        {
            // A second preview carries the same one-time command, so repeating it is harmless.
            await Task.Delay(TimeSpan.FromSeconds(2), ct);
            await telegram.Send(clip.Subject, message, guarded: text == null, ct);
        }
    }
}

internal static class VoiceText
{
    internal static string Render(VoiceStep step, string provider, string? transcript = null) => step.Locale == "en" ? step.State switch
    {
        "offered" => $"Convert this voice message to text? ({step.File!.Seconds} s)\n" +
            $"If you approve, only this recording goes to {provider}, and that provider's own retention rules apply. " +
            "Telegram already keeps the voice message in this chat until you delete it. Hamrah does not store the audio.\n\n" +
            $"Send this recording:\n/send_{step.Token}\n\nCancel:\n/cancel_{step.Token}\n\nValid for 5 minutes.",
        "unsupported" => $"Only ordinary voice messages of up to {TelegramApi.MaxSeconds} seconds can be converted. Record a shorter one or type your text.",
        "limit" => "You have used today's voice conversions. Type your text, or try again tomorrow.",
        "sent" => "Converting your voice message. The text arrives here. If nothing comes within three minutes, send a new voice message.\n\n" +
            $"Cancel:\n/cancel_{step.Token}",
        "ready" => $"Text of your voice message:\n\n{transcript}\n\nIf it is right, make a draft:\n/capture_{step.Token}\n\n" +
            $"To correct it, write and send the right text.\n\nDiscard:\n/cancel_{step.Token}\n\n" +
            "Valid for 10 minutes. Nothing is recorded until you confirm the draft.",
        "cancelled" => "Voice conversion cancelled.",
        "failed" => "This voice message could not be converted. Send a new one or type your text.",
        _ => "This command is no longer valid. Send a new voice message."
    } : step.State switch
    {
        "offered" => $"این پیام صوتی به متن تبدیل شود؟ ({step.File!.Seconds} ثانیه)\n" +
            $"اگر تأیید کنید، فقط همین صدا برای {provider} فرستاده می‌شود و قواعد نگهداری همان سرویس دربارهٔ آن اجرا می‌شود. " +
            "تلگرام هم پیام صوتی را تا وقتی خودتان پاکش نکنید در این گفتگو نگه می‌دارد. همراه صدا را ذخیره نمی‌کند.\n\n" +
            $"ارسال همین صدا:\n/send_{step.Token}\n\nانصراف:\n/cancel_{step.Token}\n\nتا ۵ دقیقه معتبر است.",
        "unsupported" => $"فقط پیام صوتی معمولی تا {TelegramApi.MaxSeconds} ثانیه تبدیل می‌شود. پیام کوتاه‌تری ضبط کنید یا متن را بنویسید.",
        "limit" => "سهم امروز تبدیل صدا تمام شده است. متن را بنویسید یا فردا دوباره امتحان کنید.",
        "sent" => "صدای شما در حال تبدیل به متن است. متن همین‌جا می‌آید. اگر تا سه دقیقه چیزی نرسید، پیام صوتی تازه بفرستید.\n\n" +
            $"لغو:\n/cancel_{step.Token}",
        "ready" => $"متن پیام صوتی شما:\n\n{transcript}\n\nاگر درست است، پیش‌نویس بسازید:\n/capture_{step.Token}\n\n" +
            $"برای اصلاح، متن درست را بنویسید و بفرستید.\n\nکنار گذاشتن:\n/cancel_{step.Token}\n\n" +
            "تا ۱۰ دقیقه معتبر است. تا پیش‌نویس را تأیید نکنید چیزی ثبت نمی‌شود.",
        "cancelled" => "تبدیل صدا لغو شد.",
        "failed" => "این پیام صوتی به متن تبدیل نشد. پیام تازه‌ای بفرستید یا متن را بنویسید.",
        _ => "این فرمان دیگر معتبر نیست. پیام صوتی تازه بفرستید."
    };
}
