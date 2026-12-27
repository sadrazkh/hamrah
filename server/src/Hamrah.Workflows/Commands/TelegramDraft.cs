using System.Text;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    public async Task<string?> TelegramDraft(ITelegram links, long subject, long message, long sent, string text,
        bool confirmations, CancellationToken ct)
    {
        text = text.Trim();
        if (text.Length is 0 or > 2000 || text.Contains('\0')) return null;
        // The reviewed text of a voice message. It stands in for the same words typed by the user.
        var preview = text.StartsWith("/capture_", StringComparison.Ordinal) ? text[9..] : null;
        var action = preview == null && text.StartsWith('/') ? text.Split(' ', 4, StringSplitOptions.RemoveEmptyEntries) : null;
        var review = action != null && action[0] is "/review" or "/both" or "/approve" or "/ack" or "/options" or "/choose";
        if (review && !confirmations || !review && action != null && action[0] is not ("/dismiss" or "/edit" or "/ria" or "/tom"))
            return null;

        string? reply = null;
        await transaction.Execute(async token =>
        {
            var session = await links.TakeDraft(subject, message, sent, token);
            if (session == null) return;
            var (owner, cards) = session;
            var scope = await stream.Open(owner.Workspace, owner.Member, Guid.Empty, token);
            cards = cards.Where(c => c.Workspace == owner.Workspace && c.Member == owner.Member &&
                c.Epoch == scope.Epoch).ToArray();
            var en = owner.Locale == "en";
            if (action == null)
            {
                var transcript = await links.TakeTranscript(preview, token);
                if (preview != null && transcript == null)
                {
                    reply = en ? "This text is no longer available. Send a new voice message." : "این متن دیگر در دسترس نیست. پیام صوتی تازه بفرستید.";
                    return;
                }
                text = transcript ?? text;
            }
            var at = DateTimeOffset.FromUnixTimeSeconds(sent);
            if (action == null && confirmations && assistant.ReadIncome(text, at, owner.Zone, owner.Locale) is { } received)
            {
                reply = await OfferIncome(links, scope, owner, cards, received, at, en, token);
                return;
            }
            var operation = Guid.CreateVersion7();
            Command command;
            if (action == null)
            {
                command = new(operation, Guid.CreateVersion7(), "CaptureText", null,
                    JsonSerializer.SerializeToElement(new
                    {
                        text, timeZone = owner.Zone, capturedAt = at, locale = owner.Locale,
                        allowExternalProcessing = false
                    }));
            }
            else
            {
                if (action.Length < 2 || !Guid.TryParseExact(action[1], "N", out var handle)) return;
                if (review && action.Length != 2) return;
                if (action[0] is "/approve" or "/ack")
                {
                    reply = await ConfirmCard(links, scope, cards, handle, action[0] == "/ack", en, token);
                    return;
                }
                var card = cards.SingleOrDefault(x => action[0] == "/choose"
                    ? x.Choices?.Any(o => o.Token == handle) == true : x.Token == handle);
                if (card == null || at >= card.Expires) return;
                if (review && !card.CanConfirm) return;
                if (card.IsIncome)
                {
                    reply = await IncomeCard(links, scope, cards, card, action, at, en, token);
                    return;
                }
                if (action[0] is "/review" or "/both" or "/options")
                {
                    reply = await ReviewCard(links, scope, cards, card, action[0], en, token);
                    return;
                }
                var edit = CardCommand(action, card, operation);
                if (edit == null) return;
                command = edit;
                cards = cards.Where(x => x.Token != card.Token).ToArray();
            }

            var effect = await assistant.Edit(owner.Workspace, "telegram", command,
                await finance.Choices(owner.Workspace, token), token);
            stream.Append(scope, command, effect);
            if (effect.Error != null)
            {
                reply = effect.Error == "draft.changed"
                    ? (en ? "Draft changed. Open Hamrah to review it." : "پیش‌نویس تغییر کرده است. آن را در همراه بررسی کنید.")
                    : effect.Error == "draft.rephrase"
                    ? confirmations
                        ? (en ? "I could not read that. Send a task, an expense or money you received, with its amount and unit."
                            : "متوجه نشدم. کار، هزینه یا پولی را که دریافت کرده‌اید با مبلغ و واحد بنویسید.")
                    : (en ? "I could not read that. Send a task or an expense with its amount and unit. Record money you received in the Hamrah app."
                        : "متوجه نشدم. کار یا هزینه را با مبلغ و واحد بنویسید. پولی را که دریافت کرده‌اید در برنامهٔ همراه ثبت کنید.")
                    : (en ? "Please rephrase with an explicit value." : "لطفاً دوباره با مقدار مشخص بنویسید.");
                if (effect.Error == "draft.changed") links.StoreDraftCards(cards);
                return;
            }
            if (command.Type == "DismissDraftItem")
            {
                links.StoreDraftCards(cards);
                reply = en ? "Draft dismissed." : "پیش‌نویس کنار گذاشته شد.";
                return;
            }
            var lines = new List<string>();
            var next = new List<TelegramDraftCard>();
            // A pending income exists nowhere else, so another message leaves it in place.
            next.AddRange(action != null ? cards : cards.Where(c => c.IsIncome));
            foreach (var change in effect.Changes.Where(c => c.Kind == "draft_item"))
            {
                var value = change.Value!.Value;
                var card = new TelegramDraftCard(Guid.NewGuid(), change.Id, change.Version,
                    value.GetProperty("intent").GetString()!, at.AddMinutes(10),
                    owner.Workspace, owner.Member, scope.Epoch, confirmations);
                next.Add(card);
                lines.Add(RenderDraft(card, value.GetProperty("payload"), en) +
                    (confirmations ? $"\n/review {card.Token:N}" +
                        (card.Intent == "RecordExpense" ? $"\n/options {card.Token:N}" : "") : ""));
            }
            if (confirmations && next.Count(c => !c.IsIncome) == 2) lines.Add($"/both {next[^1].Token:N}");
            links.StoreDraftCards([.. next]);
            reply = string.Join("\n\n", lines);
        }, ct);
        return reply;
    }

    private static Command? CardCommand(string[] action, TelegramDraftCard card, Guid operation)
    {
        if (action is ["/choose", var choice])
        {
            var option = card.Choices!.Single(o => o.Token == Guid.ParseExact(choice, "N"));
            return new(operation, card.Item, "ReviseDraftItem", card.Version,
                JsonSerializer.SerializeToElement(new { field = option.Field, mode = "choice", value = option.Value }));
        }
        if (action is ["/dismiss", _]) return new(operation, card.Item, "DismissDraftItem", card.Version,
            JsonSerializer.SerializeToElement(new { }));
        string field, value;
        if (action is ["/edit", _, var requested, var replacement])
        {
            field = requested;
            value = replacement;
        }
        else if (action is ["/ria" or "/tom", _, var amount] && amount.All(c =>
                     char.IsAsciiDigit(c) || c is >= '۰' and <= '۹' or >= '٠' and <= '٩'))
        {
            field = "amount";
            value = amount + (action[0] == "/ria" ? " rials" : " tomans");
        }
        else return null;
        if (card.Intent == "RecordExpense" ? field != "amount" : field is not ("title" or "dueDate" or "dueTime"))
            return null;
        return new(operation, card.Item, "ReviseDraftItem", card.Version,
            JsonSerializer.SerializeToElement(new { field, mode = "freeText", value }));
    }

    private static string RenderDraft(TelegramDraftCard card, JsonElement payload, bool en)
    {
        string handle = card.Token.ToString("N");
        var dismiss = $"/dismiss {handle}";
        if (card.Intent == "RecordExpense")
        {
            var amount = payload.TryGetProperty("amount", out var money) ? money.GetString() + (en ? " IRR" : " ریال")
                : en ? "Amount or unit needed" : "مبلغ یا واحد لازم است";
            return $"{(en ? "Expense draft" : "پیش‌نویس هزینه")}\n{amount}\n" +
                $"/ria {handle} <{(en ? "rials" : "ریال")}>\n/tom {handle} <{(en ? "tomans" : "تومان")}>\n" +
                $"/edit {handle} amount <{(en ? "amount and unit" : "مبلغ و واحد")}>\n{dismiss}\n" +
                (card.CanConfirm ? "" : en ? "Review account, category and final approval in Hamrah." : "حساب، دسته و تأیید نهایی را در همراه بررسی کنید.");
        }
        var title = payload.GetProperty("title").GetString()!;
        var label = string.Concat(title.EnumerateRunes().Where(r => !Rune.IsControl(r) &&
            r.Value is not (>= 0x202a and <= 0x202e or >= 0x2066 and <= 0x2069)).Take(100));
        return $"{(en ? "Task draft" : "پیش‌نویس کار")}\n• {label}\n" +
            $"/edit {handle} title <{(en ? "title" : "عنوان")}>\n{dismiss}\n" +
            (card.CanConfirm ? "" : en ? "Final approval in Hamrah." : "تأیید نهایی در همراه.");
    }
}
