using Hamrah.Contracts;

namespace Hamrah.Workflows;

public static class TelegramEnrollmentFlow
{
    public static async Task<string?> Handle(ITelegram links, ITelegram delivery, long botId, long subject, long update, long sent,
        string text, string locale, CancellationToken ct)
    {
        string action;
        string? offer = null;
        if (text == "/start") action = "start";
        else if (text.Split(' ') is ["/accept" or "/decline", { Length: 43 } proof] &&
                 proof.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
        {
            action = text.StartsWith("/accept ", StringComparison.Ordinal) ? "accept" : "decline";
            offer = proof;
        }
        else return null;

        // Access owns the transaction. A retried webhook must not send a second reply.
        var result = await links.Enroll(botId, subject, update, sent, action, offer, locale, ct);
        if (result is null or { Replay: true }) return null;
        var en = locale == "en";
        if (action == "start" && result is { State: "offered", Offer: { Length: 43 } token })
        {
            var notice = en
                ? "Create a separate Hamrah account? Your data will be stored in the cloud. Existing accounts stay separate. To link one, decline and start pairing from Hamrah.\nWithout a verified second sign-in method, losing Telegram means losing access. Never share these commands. Send one within five minutes."
                : "حساب جداگانهٔ همراه بسازیم؟ داده‌هایتان در فضای ابری ذخیره می‌شوند. حساب‌های قبلی جدا می‌مانند. برای اتصال حساب قبلی، درخواست را رد کنید و از داخل همراه شروع کنید.\nاگر روش دوم ورود را تأیید نکرده باشید، با از دست دادن تلگرام دسترسی به حساب را از دست می‌دهید. این دستورها را به کسی ندهید. تا پنج دقیقه یکی را بفرستید.";
            return $"{notice}\n{(en ? "Accept and create" : "پذیرش و ساخت حساب")}\n/accept {token}\n" +
                $"{(en ? "Decline" : "رد درخواست")}\n/decline {token}";
        }
        if (action == "decline" && result.State == "declined")
            return en ? "Request cancelled. No account was created." : "درخواست لغو شد. حسابی ساخته نشد.";
        if (result.OwnerId is not Guid owner || result.WorkspaceId is null ||
            result.State is not ("sole" or "linked") || action == "decline" ||
            action == "accept" && result.State != "sole" ||
            !await delivery.CanReply(botId, subject, owner, ct)) return null;

        if (action == "start")
            return en ? "Welcome back. Your Hamrah account is connected." : "خوش آمدید. حساب همراه شما متصل است.";
        return en
            ? "Your Hamrah account is ready. Reports, drafts and reminders remain off. Without a verified second sign-in method, losing Telegram means losing access."
            : "حساب همراه شما آماده است. گزارش‌ها، پیش‌نویس‌ها و یادآوری‌ها خاموش‌اند. اگر روش دوم ورود را تأیید نکرده باشید، با از دست دادن تلگرام دسترسی به حساب را از دست می‌دهید.";
    }
}
