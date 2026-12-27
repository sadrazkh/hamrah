using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    // Money received in the private chat. The card holds it until approval, and then the ordinary RecordIncome command
    // posts it, so every client sees a finished ledger entry and never an unknown kind of draft.
    private async Task<string> OfferIncome(ITelegram links, Scope scope, TelegramOwner owner, TelegramDraftCard[] cards,
        IncomeText received, DateTimeOffset at, bool en, CancellationToken ct)
    {
        var choices = await finance.Choices(owner.Workspace, ct, "income");
        if (choices.Accounts.Length == 0 || choices.Categories.Count == 0)
            return en ? "Nothing was recorded. First create an account and an income category in Hamrah, then send this again."
                : "چیزی ثبت نشد. اول در برنامهٔ همراه یک حساب و یک دستهٔ درآمد بسازید و بعد همین پیام را دوباره بفرستید.";
        var card = new TelegramDraftCard(Guid.NewGuid(), Guid.CreateVersion7(), "1", "RecordIncome", at.AddMinutes(10),
            owner.Workspace, owner.Member, scope.Epoch, true, Income: new(Short(received.Title, 240), received.OccurredAt,
                owner.Zone, received.Amount, choices.Accounts is [var only] ? only : null,
                choices.Categories.Count == 1 ? choices.Categories.Keys.Single() : null));
        var lines = new List<string>
        {
            RenderIncome(card, await MoneyLabels(owner.Workspace, choices, ct), en)
        };
        if (received.Rest.Length > 0)
            lines.Add((en ? "Not part of this income. Send separately:" : "این بخش‌ها جزو این درآمد نیست. جداگانه بفرستید:") + "\n" +
                string.Join("\n", received.Rest.Take(5).Select(part => "• " + Short(part, 100))));
        if (cards.Any(c => c.Income != null))
            lines.Add(en ? "The previous income was not approved and was not recorded."
                : "درآمد قبلی تأیید نشده بود و ثبت نشد.");
        links.StoreDraftCards([.. cards.Where(c => !c.IsIncome), card]);
        return string.Join("\n\n", lines);
    }

    private async Task<string?> IncomeCard(ITelegram links, Scope scope, TelegramDraftCard[] cards, TelegramDraftCard card,
        string[] action, DateTimeOffset at, bool en, CancellationToken ct)
    {
        if (card.Income is not { } income) return en ? "This income is already recorded." : "این درآمد قبلاً ثبت شده است.";
        if (action is ["/dismiss", _])
        {
            links.StoreDraftCards(cards.Where(c => c.Token != card.Token).ToArray());
            return en ? "Income dismissed. Nothing was recorded." : "درآمد کنار گذاشته شد و چیزی ثبت نشد.";
        }
        var choices = await finance.Choices(scope.WorkspaceId, ct, "income");
        var names = await MoneyLabels(scope.WorkspaceId, choices, ct);
        // An account can disappear only with its workspace, but never trust a stored choice.
        if (income.Account is { } wallet && !choices.Accounts.Contains(wallet)) income = income with { Account = null };
        if (income.Category is { } category && !choices.Categories.ContainsKey(category)) income = income with { Category = null };
        // Also an account list that is too long for one message.
        var elsewhere = en ? "The accounts and categories cannot be told apart or listed here. Record this income in Hamrah."
            : "حساب‌ها و دسته‌ها اینجا قابل تشخیص یا نمایش نیستند. این درآمد را در برنامهٔ همراه ثبت کنید.";
        if (names == null && action[0] is "/options" or "/review") return elsewhere;
        if (action is ["/options", _]) return OfferChoices(links, cards, card, choices, names!, en) ?? elsewhere;
        if (action is ["/review", _]) return ReviewIncome(links, cards, card with { Income = income }, names!, en);

        TelegramIncome? changed = action switch
        {
            ["/choose", var token] => card.Choices!.Single(o => o.Token == Guid.ParseExact(token, "N")) is var option &&
                option.Field == "accountId" ? income with { Account = option.Value } : income with { Category = option.Value },
            ["/edit", _, "title", var title] when Label(title).Trim().Length > 0 => income with { Title = Short(title, 240) },
            ["/edit", _, "amount", var text] when assistant.ReadAmount(text) is { } irr => income with { Amount = irr },
            ["/ria" or "/tom", _, var number] when assistant.ReadAmount(number + (action[0] == "/ria" ? " rials" : " tomans"))
                is { } irr => income with { Amount = irr },
            _ => null
        };
        if (changed == null)
            return action[0] == "/both" ? null : en ? "Please rephrase with an explicit value." : "لطفاً دوباره با مقدار مشخص بنویسید.";
        // A new handle also withdraws every review and choice that the old text led to.
        var next = card with { Token = Guid.NewGuid(), Expires = at.AddMinutes(10), Income = changed, Review = null, Choices = null };
        ReplaceCard(links, [.. cards.Where(c => c.Token != card.Token), next], next);
        return RenderIncome(next, names, en);
    }

    private static string ReviewIncome(ITelegram links, TelegramDraftCard[] cards, TelegramDraftCard card,
        Dictionary<(string Kind, Guid Id), string> names, bool en)
    {
        if (card.Income is not { Amount: { } amount, Account: { } account, Category: { } category } income)
            return RenderIncome(card, names, en);
        var review = new TelegramReview(Guid.NewGuid(), new Command(Guid.CreateVersion7(), card.Item, "RecordIncome", null,
            JsonSerializer.SerializeToElement(new
            {
                accountId = account, categoryId = category, amount, currency = "IRR",
                occurredAt = income.OccurredAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture),
                timeZone = income.Zone, description = income.Title
            })), null);
        ReplaceCard(links, cards, card with { Review = review });
        return $"{(en ? "Record this income?" : "این درآمد ثبت شود؟")}\n• {income.Title}\n{Rials(amount, en)}\n" +
            $"{names[("ledger_account", account)]} · {names[("category", category)]}\n{Day(income)} · {income.Zone}\n" +
            $"/approve {review.Token:N}";
    }

    private static string Settled(ITelegram links, TelegramDraftCard[] cards, TelegramDraftCard card, Outcome result, bool en)
    {
        if (result.Status is not ("accepted" or "alreadyApplied"))
            return en ? "Not recorded. Check the account and the category in Hamrah, then send the income again."
                : "ثبت نشد. حساب و دسته را در همراه بررسی کنید و درآمد را دوباره بفرستید.";
        // Keep the review, so that a lost reply can be asked for again, but not the text.
        if (card.Income != null) ReplaceCard(links, cards, card with { Income = null, Choices = null });
        return en ? "Income recorded." : "درآمد ثبت شد.";
    }

    private static string RenderIncome(TelegramDraftCard card, Dictionary<(string Kind, Guid Id), string>? names, bool en)
    {
        var income = card.Income!;
        var handle = card.Token.ToString("N");
        string Name(string kind, Guid? id, string missing) => id is { } known && names != null ? names[(kind, known)] : missing;
        List<string> lines =
        [
            en ? "Income draft" : "پیش‌نویس درآمد", "• " + income.Title,
            income.Amount is { } amount ? Rials(amount, en) : en ? "Amount or unit needed" : "مبلغ یا واحد لازم است",
            $"{Name("ledger_account", income.Account, en ? "Account needed" : "حساب لازم است")} · " +
                Name("category", income.Category, en ? "Income category needed" : "دستهٔ درآمد لازم است"),
            Day(income)
        ];
        if (income.Amount == null)
            lines.AddRange([$"/ria {handle} <{(en ? "rials" : "ریال")}>", $"/tom {handle} <{(en ? "tomans" : "تومان")}>"]);
        lines.AddRange([$"/edit {handle} amount <{(en ? "amount and unit" : "مبلغ و واحد")}>",
            $"/edit {handle} title <{(en ? "title" : "عنوان")}>", $"/options {handle}", $"/dismiss {handle}"]);
        if (income is { Amount: not null, Account: not null, Category: not null }) lines.Add($"/review {handle}");
        lines.Add(en ? "Not recorded yet. Approve it here within 10 minutes. It is not in the Hamrah app before that."
            : "هنوز ثبت نشده است. تا ۱۰ دقیقه همین‌جا تأییدش کنید. پیش از آن در برنامهٔ همراه دیده نمی‌شود.");
        return string.Join("\n", lines);
    }

    private static string Rials(string irr, bool en)
    {
        var value = decimal.Parse(irr, CultureInfo.InvariantCulture);
        return string.Create(CultureInfo.InvariantCulture,
            $"{value / 10:#,0.#} {(en ? "toman" : "تومان")} ({value:#,0} {(en ? "IRR" : "ریال")})");
    }

    private static string Day(TelegramIncome income) => TimeZoneInfo
        .ConvertTime(income.OccurredAt, TimeZoneInfo.FindSystemTimeZoneById(income.Zone))
        .ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Short(string text, int limit) => string.Concat(Label(text).EnumerateRunes().Take(limit)).Trim();
}
