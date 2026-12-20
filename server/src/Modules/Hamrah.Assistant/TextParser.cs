using System.Globalization;
using System.Text.RegularExpressions;

namespace Hamrah.Assistant;

public sealed record Suggestion(string Intent, Dictionary<string, string> Payload, string[] Missing);

/// <summary>Derives reviewable drafts only. The caller resolves authorized account and category IDs.</summary>
public static class TextParser
{
    private static Regex Pattern(string expression) => new(expression,
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);

    private static readonly Regex Separator = Pattern(@"[،؛;\n]+|[.,]\s+");
    private static readonly Regex Joiner = Pattern(@"\s+(?:و|and)\s+(پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|تماس|ساعت|call\b|tomorrow\b)");
    private static readonly Regex Spending = Pattern(@"خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:spent|paid|bought|tomans?|rials?)\b");
    private static readonly Regex Planning = Pattern(@"فردا|ساعت|تماس|زنگ|یادآوری|انجام|\b(?:call|tomorrow|remind|task)\b");
    private static readonly Regex Numbers = Pattern(@"[0-9][0-9,]*");
    private static readonly Regex BadAmount = Pattern(@"(?:[-−+./٫:]|\bminus\b|منفی)\s*[0-9]|[0-9][.٫:/][0-9]");
    private static readonly Regex Grouping = Pattern(@"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$");
    private const string Unit = @"(?:تومان|تومن|ریال|tomans?|rials?)\b";
    private static readonly Regex Units = Pattern(Unit);
    private static readonly Regex ScaleUnit = Pattern(@"^\s*(هزار|میلیون|thousand|million|k)?\s*(" + Unit + ")");
    private static readonly Regex Clock = Pattern(@"(?:ساعت\s*|\bat\s+)([0-9:]+)(?:\s*([ap]\.?m\.?|صبح\b|عصر\b|شب\b|بعد[\s\u200C]*(?:از[\s\u200C]*)?ظهر\b|ظهر\b))?");
    private static readonly Regex ClockContinuation = Pattern(@"^\s*(?:[-–—/٫:.,]\s*[0-9]|(?:to|or|and|تا|یا|و)\s+(?:[0-9]|نیم|ربع)|(?:am|pm|صبح|ظهر|عصر|شب)\b)");
    private static readonly Regex FutureAction = Pattern(@"پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b");
    private static readonly Regex Completed = Pattern(@"دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b");
    private static readonly Regex Day = Pattern(@"پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امروز|\b(?:today|tomorrow)\b");
    private static readonly Regex Later = Pattern(@"پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b");
    private static readonly Regex Tomorrow = Pattern(@"فردا|\btomorrow\b");
    private static readonly Regex DateWords = Pattern(@"پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امروز|\b(?:tomorrow|today|remind me to)\b");
    private static readonly Regex Spaces = Pattern(@"\s+");
    private static readonly Regex Phone = Pattern(@"^با (.+?) (?:تماس بگیرم|زنگ بزنم)$");

    public static IReadOnlyList<Suggestion> Parse(string text, DateTimeOffset capturedAt, string timeZone, string locale)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 4000 || text.Contains('\0') ||
            locale is not ("fa-IR" or "en") || string.IsNullOrWhiteSpace(timeZone) ||
            !TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var zone) || !zone.HasIanaId) return [];
        var date = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(capturedAt, zone).DateTime);
        if (date.Year is < 1900 or > 2200) return [];

        var normalized = string.Create(text.Length, text, static (buffer, source) =>
        {
            for (int i = 0; i < source.Length; i++)
                buffer[i] = source[i] switch
                {
                    >= '۰' and <= '۹' => (char)('0' + source[i] - '۰'),
                    >= '٠' and <= '٩' => (char)('0' + source[i] - '٠'),
                    '٬' => ',', 'ي' => 'ی', 'ك' => 'ک', _ => source[i]
                };
        });

        var result = new List<Suggestion>(2);
        foreach (var clause in Separator.Split(Joiner.Replace(normalized, "\n$1")))
        {
            var part = clause.Trim();
            if (part.Length == 0) continue;
            var planned = FutureAction.IsMatch(part);
            if (Day.Count(part) > 1 || (planned && Completed.IsMatch(part))) return [];
            var expense = !planned && Spending.IsMatch(part);
            var task = planned || Planning.IsMatch(part);
            // Never drop a clause or turn a reminder to pay into a completed purchase.
            if (expense == task || result.Count == 2) return [];
            var draft = expense ? Purchase(part) : Plan(part, date, timeZone);
            if (draft == null || result.Any(item => item.Intent == draft.Intent)) return [];
            result.Add(draft);
        }
        return result;
    }

    private static Suggestion Purchase(string text)
    {
        Dictionary<string, string> fields = new() { ["currency"] = "IRR" };
        Suggestion Unresolved() => new("RecordExpense", fields, ["amount"]);
        if (BadAmount.IsMatch(text) || Numbers.Count(text) != 1 || Units.Count(text) != 1) return Unresolved();
        var digits = Numbers.Match(text);
        if (digits.Index > 0 && (text[digits.Index - 1] == ',' || char.IsLetter(text[digits.Index - 1]))) return Unresolved();
        var unit = ScaleUnit.Match(text[(digits.Index + digits.Length)..]);
        if (!unit.Success || !Grouping.IsMatch(digits.Value) ||
            !long.TryParse(digits.Value.Replace(",", ""), NumberStyles.None, CultureInfo.InvariantCulture,
                out var amount) || amount <= 0) return Unresolved();

        var factor = unit.Groups[1].Value.ToLowerInvariant() switch
        {
            "" => 1,
            "میلیون" or "million" => 1_000_000,
            _ => 1_000
        };
        if (unit.Groups[2].Value.ToLowerInvariant() is not ("ریال" or "rial" or "rials")) factor *= 10;
        if (amount > long.MaxValue / factor) return Unresolved();
        fields["amount"] = (amount * factor).ToString(CultureInfo.InvariantCulture);
        return new("RecordExpense", fields, []);
    }

    private static Suggestion? Plan(string text, DateOnly date, string zone)
    {
        if (Later.IsMatch(text)) date = date.AddDays(2);
        else if (Tomorrow.IsMatch(text)) date = date.AddDays(1);
        if (date.Year > 2200) return null;
        var clock = Clock.Match(text);
        var dueTime = clock.Success && Clock.Count(text) == 1 ? ReadClock(text, clock) : null;
        var title = dueTime == null ? text : Clock.Replace(text, " ");
        title = Spaces.Replace(DateWords.Replace(title, " "), " ").Trim().TrimEnd('.', '!', '،').Trim();
        title = Phone.Replace(title, "تماس با $1");
        if (title.Length is 0 or > 240) return null;

        var fields = new Dictionary<string, string>
        {
            ["title"] = title,
            ["dueDate"] = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["timeZone"] = zone
        };
        if (dueTime != null) fields["dueTime"] = dueTime;
        return new("CreateTask", fields, clock.Success && dueTime == null ? ["dueTime"] : []);
    }

    private static string? ReadClock(string text, Match match)
    {
        int end = match.Index + match.Length;
        if (end < text.Length && char.IsLetterOrDigit(text[end])) return null;
        if (ClockContinuation.IsMatch(text[end..])) return null;
        var parts = match.Groups[1].Value.Split(':');
        if (parts.Length > 2 || parts[0].Length is 0 or > 2 ||
            (parts.Length == 2 && parts[1].Length != 2)) return null;
        int hour = int.Parse(parts[0], CultureInfo.InvariantCulture);
        int minute = parts.Length == 1 ? 0 : int.Parse(parts[1], CultureInfo.InvariantCulture);
        var suffix = match.Groups[2].Value.Replace(".", "").ToLowerInvariant();
        if (hour > 23 || minute > 59 || (suffix.Length > 0 && hour is < 1 or > 12)) return null;
        if (suffix == "ظهر" && hour != 12) return null;
        if (suffix.Length > 0)
        {
            var beforeNoon = suffix is "am" or "صبح" || (suffix == "شب" && hour == 12);
            hour = hour % 12 + (beforeNoon ? 0 : 12);
        }
        return new TimeOnly(hour, minute).ToString("HH:mm", CultureInfo.InvariantCulture);
    }
}
