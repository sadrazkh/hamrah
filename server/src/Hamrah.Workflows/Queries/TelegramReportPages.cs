using System.Globalization;
using System.Text;

namespace Hamrah.Workflows;

/// <summary>Format a stable, already authorized projection ordered by the caller.</summary>
public static class TelegramReportPages
{
    public sealed record TaskRow(string Title, TimeOnly? Time);
    public sealed record DueRow(string Title, long AmountIrr);

    public static string Render(DateOnly day, bool english, IReadOnlyList<TaskRow> tasks,
        IReadOnlyList<DueRow> dues, long spentIrr, int page)
    {
        const int taskLimit = 8, dueLimit = 6;
        int last = Math.Max((tasks.Count - 1) / taskLimit, (dues.Count - 1) / dueLimit);
        if (page < 0 || page > last) throw new ArgumentOutOfRangeException(nameof(page));

        string Amount(long irr) => (irr / 10m).ToString("#,0.#", CultureInfo.InvariantCulture)
            + (english ? " toman" : " تومان");
        var lines = new List<string>();
        if (page == 0)
        {
            lines.Add((english ? "Today " : "امروز ") + day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            lines.Add((english ? "Expenses " : "هزینه‌ها ") + Amount(spentIrr));
            lines.Add((english ? "Open tasks " : "کارهای باز ") + tasks.Count.ToString(CultureInfo.InvariantCulture));
            lines.Add((english ? "Payments due " : "پرداخت‌های سررسیدشده ") + dues.Count.ToString(CultureInfo.InvariantCulture));
        }
        if (tasks.Count == 0 && dues.Count == 0)
            lines.Add(english ? "Nothing is scheduled today." : "برای امروز کاری برنامه‌ریزی نشده است.");

        if ((long)page * taskLimit < tasks.Count)
            foreach (var task in tasks.Skip(page * taskLimit).Take(taskLimit))
            {
                var time = task.Time is TimeOnly t ? t.ToString("HH:mm", CultureInfo.InvariantCulture) + " " : "";
                lines.Add("• " + time + Title(task.Title));
            }
        foreach (var due in dues.Skip(page * dueLimit).Take(dueLimit))
            lines.Add("• " + Title(due.Title) + " · " + Amount(due.AmountIrr));
        return string.Join("\n", lines);
    }

    private static string Title(string raw) => string.Concat(raw.EnumerateRunes().Take(100)
        .Select(r => Rune.IsControl(r) || r.Value is 0x61c or 0x200e or 0x200f or
            >= 0x2028 and <= 0x202e or >= 0x2066 and <= 0x2069 ? " " : r.ToString()));
}
