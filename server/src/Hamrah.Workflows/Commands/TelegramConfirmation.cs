using System.Text;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    private static void ReplaceCard(ITelegram links, TelegramDraftCard[] cards, TelegramDraftCard replacement) =>
        links.StoreDraftCards(cards.Select(c => c.Token == replacement.Token ? replacement : c).ToArray());

    private static string Label(string text) => string.Concat(text.EnumerateRunes().Where(r =>
        !Rune.IsControl(r) && r.Value is not (>= 0x202a and <= 0x202e or >= 0x2066 and <= 0x2069)));

    // Identical displayed labels cannot safely distinguish two financial targets, so they return null.
    private async Task<Dictionary<(string Kind, Guid Id), string>?> MoneyLabels(Guid workspace, MoneyChoices choices,
        CancellationToken ct)
    {
        var names = (await finance.Snapshot(workspace, ct)).Where(c => c.Kind is "ledger_account" or "category")
            .ToDictionary(c => (c.Kind, c.Id), c => Label(c.Value!.Value
                .GetProperty(c.Kind == "category" ? "title" : "name").GetString()!));
        bool Distinct(string kind, IReadOnlyCollection<Guid> ids) => ids.Select(id => names[(kind, id)])
            .Distinct(StringComparer.OrdinalIgnoreCase).Count() == ids.Count;
        return Distinct("ledger_account", choices.Accounts) && Distinct("category", choices.Categories.Keys) ? names : null;
    }

    private static string? OfferChoices(ITelegram links, TelegramDraftCard[] cards, TelegramDraftCard card,
        MoneyChoices choices, Dictionary<(string Kind, Guid Id), string> names, bool en)
    {
        var options = choices.Accounts.Select(id => new TelegramChoice(Guid.NewGuid(), "accountId", id))
            .Concat(choices.Categories.Keys.Select(id => new TelegramChoice(Guid.NewGuid(), "categoryId", id)))
            .ToArray();
        var list = string.Join("\n", options.Select(o =>
        {
            var wallet = o.Field == "accountId";
            var type = wallet ? (en ? "Wallet" : "حساب") : (en ? "Category" : "دسته");
            return $"{type} • {names[(wallet ? "ledger_account" : "category", o.Value)]}\n/choose {o.Token:N}";
        }));
        if (options.Length is 0 or > 32 || list.Length > 3900) return null;
        ReplaceCard(links, cards, card with { Choices = options });
        return list;
    }

    private async Task<string?> ReviewCard(ITelegram links, Scope scope, TelegramDraftCard[] cards,
        TelegramDraftCard card, string action, bool en, CancellationToken ct, Action<Command>? prepared = null)
    {
        var sibling = action == "/both" ? cards.SingleOrDefault(x => x.Token != card.Token && !x.IsIncome) : null;
        if (action == "/both" && sibling is not { CanConfirm: true }) return null;
        TelegramDraftCard[] selected = sibling == null ? [card] : [card, sibling];
        var workspace = scope.WorkspaceId;
        var fallback = en ? "Check incomplete or changed drafts in Hamrah." : "پیش‌نویس ناقص یا تغییرکرده را در همراه بررسی کنید.";
        var choices = await finance.Choices(workspace, ct);
        var names = selected.Any(c => c.Intent == "RecordExpense") ? await MoneyLabels(workspace, choices, ct) : [];
        if (names == null) return fallback;
        if (action == "/options")
        {
            if (card.Intent != "RecordExpense") return null;
            return OfferChoices(links, cards, card, choices, names, en) ?? fallback;
        }

        var drafts = await assistant.Snapshot(workspace, ct);
        var lines = new List<string>();
        var targets = new List<Target>();
        Guid? capture = null;
        foreach (var item in selected)
        {
            var row = drafts.SingleOrDefault(d => d.Kind == "draft_item" && d.Id == item.Item);
            if (row?.Version != item.Version || row.Value is not JsonElement draft ||
                draft.GetProperty("state").GetString() != "ready") return fallback;
            capture ??= draft.GetProperty("captureId").GetGuid();
            if (capture != draft.GetProperty("captureId").GetGuid()) return fallback;
            var payload = draft.GetProperty("payload");
            string Field(string field) => payload.TryGetProperty(field, out var value) ? Label(value.GetString()!) : "";
            if (item.Intent == "CreateTask")
            {
                if (await planning.Calendar(workspace, ct) is { } calendar) targets.Add(calendar);
                lines.Add($"• {Field("title")}\n{Field("dueDate")} {Field("dueTime")} {Field("timeZone")}");
            }
            else
            {
                var wallet = payload.GetProperty("accountId").GetGuid();
                var category = payload.GetProperty("categoryId").GetGuid();
                if (!choices.Accounts.Contains(wallet) || !choices.Categories.TryGetValue(category, out var ledger))
                    return fallback;
                targets.Add(new("ledger_account", wallet, "1"));
                targets.Add(new("ledger_account", ledger, "1"));
                targets.Add(new("category", category, "1"));
                lines.Add($"• {Field("amount")} IRR · {names[("ledger_account", wallet)]} · {names[("category", category)]}\n" +
                    $"{Field("occurredAt")} · {Field("timeZone")}");
            }
        }
        var command = new Command(Guid.CreateVersion7(), capture!.Value, "ConfirmDraftItems", "1",
            JsonSerializer.SerializeToElement(new
            {
                items = selected.Select(i => new { itemId = i.Item, version = i.Version }), targets
            }, Wire.Options));
        if (prepared != null)
        {
            prepared(command);
            return null;
        }
        var review = new TelegramReview(Guid.NewGuid(), command, sibling?.Token);
        ReplaceCard(links, cards, card with { Review = review });
        return (en ? "Confirm these items?" : "این موارد ثبت شوند؟") + "\n" +
            string.Join("\n", lines) + $"\n/approve {review.Token:N}";
    }

    private async Task<string?> ConfirmCard(ITelegram links, Scope scope, TelegramDraftCard[] cards,
        Guid handle, bool acknowledge, bool en, CancellationToken ct)
    {
        var card = cards.SingleOrDefault(c => c.CanConfirm &&
            (acknowledge ? c.Review?.Acknowledge : c.Review?.Token) == handle);
        if (card?.Review is not { } review ||
            review.Sibling is Guid other && !cards.Any(c => c.Token == other && c.CanConfirm)) return null;
        var cmd = acknowledge ? review.Retry! : review.Command;
        // Replaying the original approval after its acknowledgement can only read the final receipt.
        if (!acknowledge && review.Retry is { } retry &&
            await stream.Lookup(scope, retry.OperationId, retry, ct) is { } completed)
            return completed.Status is "accepted" or "alreadyApplied"
                ? (en ? "Recorded." : "ثبت شد.")
                : (en ? "No new changes. Review in Hamrah." : "تغییر تازه‌ای ثبت نشد. در همراه بررسی کنید.");
        var result = await stream.Lookup(scope, cmd.OperationId, cmd, ct);
        if (result == null)
        {
            var reviewed = acknowledge && await stream.Reviewed(scope, cmd, ct);
            if (acknowledge && !reviewed) return null;
            result = card.IsIncome ? stream.Append(scope, cmd, await finance.Apply(scope, cmd, false, ct))
                : await Draft(scope, "telegram", cmd, reviewed, ct);
        }
        if (card.IsIncome) return Settled(links, cards, card, result, en);
        if (result.Status is "accepted" or "alreadyApplied") return en ? "Recorded." : "ثبت شد.";
        if (result.Warning is not { } warning)
            return en ? "No new changes. Review in Hamrah." : "تغییر تازه‌ای ثبت نشد. در همراه بررسی کنید.";
        if (review.Retry == null || acknowledge)
        {
            review = review with
            {
                Acknowledge = Guid.NewGuid(),
                Retry = cmd with { OperationId = Guid.CreateVersion7(), Warnings = [warning] }
            };
            ReplaceCard(links, cards, card with { Review = review });
        }
        var reason = review.Retry!.Warnings![0].Code == "balance.unknown"
            ? (en ? "Unknown balance." : "موجودی نامشخص است.")
            : (en ? "Balance will be negative." : "موجودی منفی می‌شود.");
        return $"{reason} {(en ? "Accept and record?" : "با این هشدار ثبت شود؟")}\n/ack {review.Acknowledge:N}";
    }
}
