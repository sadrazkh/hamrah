using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class RegisteredReads
{
    public async Task<string?> TelegramToday(ITelegram links, long subject, long message, long sent, CancellationToken ct)
    {
        string? text = null;
        await transaction.Execute(async token =>
        {
            var owner = await links.TakeToday(subject, message, sent, token);
            if (owner == null) return;
            await stream.Open(owner.Workspace, owner.Member, Guid.Empty, token);
            var zone = TimeZoneInfo.FindSystemTimeZoneById(owner.Zone);
            var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.GetUtcNow(), zone).DateTime);
            var dates = await planning.Snapshot(owner.Workspace, token);
            var money = await finance.Snapshot(owner.Workspace, token);
            text = Summary(dates, money, day, owner.Locale == "en");
        }, ct);
        return text;
    }

    private static string Summary(Change[] dates, Change[] money, DateOnly day, bool en)
    {
        var date = day.ToString("yyyy-MM-dd", Culture);
        var titles = dates.Where(x => x.Kind == "task").ToDictionary(x => x.Id, x => Field(Value(x), "title"));
        var tasks = dates.Where(x => x.Kind == "occurrence").Select(Value)
            .Where(x => Field(x, "plannedDate") == date && Field(x, "state") == "open")
            .OrderBy(x => Field(x, "plannedTime") ?? "99:99", StringComparer.Ordinal).ToArray();
        var due = money.Where(x => x.Kind == "due_slot").Select(Value)
            .Where(x => Field(x, "dueDay") == date && Field(x, "state") == "open").ToArray();
        var spent = new Ledger(money, day, day.AddDays(1)).NetExpense;
        string Amount(string value) => (decimal.Parse(value, Culture) / 10m).ToString("#,0.#", Culture)
            + (en ? " toman" : " تومان");
        static string Title(string? raw) => string.Concat(new string((raw ?? "").Select(c =>
            char.IsControl(c) || c is >= '\u202a' and <= '\u202e' or >= '\u2066' and <= '\u2069' ? ' ' : c)
            .ToArray()).EnumerateRunes().Take(100));
        var lines = new List<string> {
            (en ? "Today " : "امروز ") + date,
            (en ? "Expenses " : "هزینه‌ها ") + Amount(spent),
            (en ? "Open tasks " : "کارهای باز ") + tasks.Length
        };
        foreach (var slot in tasks.Take(8))
            lines.Add("• " + Field(slot, "plannedTime") + " " + Title(titles.GetValueOrDefault(slot.GetProperty("taskId").GetGuid())));
        lines.Add((en ? "Payments due " : "پرداخت‌های سررسیدشده ") + due.Length);
        foreach (var slot in due.Take(6))
            lines.Add("• " + Title(Field(slot, "title")) + " · " + Amount(Field(slot, "amount")!));
        if (tasks.Length > 8 || due.Length > 6) lines.Add(en ? "More in Hamrah" : "ادامه در همراه");
        return string.Join("\n", lines);
    }
}
