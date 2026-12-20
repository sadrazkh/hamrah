using System.Text;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    public async Task<string?> TelegramDraft(ITelegram links, long subject, long message, long sent, string text,
        CancellationToken ct)
    {
        text = text.Trim();
        if (text.Length is 0 or > 2000 || text.Contains('\0')) return null;
        var action = text.StartsWith('/') ? text.Split(' ', 4, StringSplitOptions.RemoveEmptyEntries) : null;
        if (action != null && action[0] is not ("/dismiss" or "/edit" or "/ria" or "/tom")) return null;

        string? reply = null;
        await transaction.Execute(async token =>
        {
            var session = await links.TakeDraft(subject, message, sent, token);
            if (session == null) return;
            var (owner, cards) = session;
            var en = owner.Locale == "en";
            var at = DateTimeOffset.FromUnixTimeSeconds(sent);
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
                var card = cards.SingleOrDefault(x => x.Token == handle);
                if (card == null || at >= card.Expires) return;
                var edit = CardCommand(action, card, operation);
                if (edit == null) return;
                command = edit;
                cards = cards.Where(x => x.Token != handle).ToArray();
            }

            var scope = await stream.Open(owner.Workspace, owner.Member, Guid.Empty, token);
            var effect = await assistant.Edit(owner.Workspace, "telegram", command,
                await finance.Choices(owner.Workspace, token), token);
            stream.Append(scope, command, effect);
            if (effect.Error != null)
            {
                reply = effect.Error == "draft.changed"
                    ? (en ? "Draft changed. Open Hamrah to review it." : "پیش‌نویس تغییر کرده است. آن را در همراه بررسی کنید.")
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
            if (action != null) next.AddRange(cards);
            foreach (var change in effect.Changes.Where(c => c.Kind == "draft_item"))
            {
                var value = change.Value!.Value;
                var card = new TelegramDraftCard(Guid.NewGuid(), change.Id, change.Version,
                    value.GetProperty("intent").GetString()!, at.AddMinutes(10));
                next.Add(card);
                lines.Add(RenderDraft(card, value.GetProperty("payload"), en));
            }
            links.StoreDraftCards([.. next]);
            reply = string.Join("\n\n", lines);
        }, ct);
        return reply;
    }

    private static Command? CardCommand(string[] action, TelegramDraftCard card, Guid operation)
    {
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
                (en ? "Review account, category and final approval in Hamrah." : "حساب، دسته و تأیید نهایی را در همراه بررسی کنید.");
        }
        var title = payload.GetProperty("title").GetString()!;
        var label = string.Concat(title.EnumerateRunes().Where(r => !Rune.IsControl(r) &&
            r.Value is not (>= 0x202a and <= 0x202e or >= 0x2066 and <= 0x2069)).Take(100));
        return $"{(en ? "Task draft" : "پیش‌نویس کار")}\n• {label}\n" +
            $"/edit {handle} title <{(en ? "title" : "عنوان")}>\n{dismiss}\n" +
            (en ? "Final approval in Hamrah." : "تأیید نهایی در همراه.");
    }
}
