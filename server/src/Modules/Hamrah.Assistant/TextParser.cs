using System.Globalization;
using System.Text.RegularExpressions;

namespace Hamrah.Assistant;

/// <param name="BusinessDay">The past day that an expense names. Null means the day of the capture.</param>
public sealed record Suggestion(string Intent, Dictionary<string, string> Payload, string[] Missing,
    DateOnly? BusinessDay = null);

/// <summary>Derives reviewable drafts only. The caller resolves authorized account and category IDs.</summary>
public static class TextParser
{
    private static Regex Pattern(string expression) => new(expression,
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);

    private static readonly Regex Separator = Pattern(@"[،؛;\n]+|[.,]\s+");
    // These expressions are repeated in parse.ts and Capture.kt. The shared phrase fixture covers all three.
    private static readonly Regex Joiner = Pattern(@"\s+(?:و|and)\s+(پس[ \u200c]*فردا|(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امشب|دیروز|" +
        @"تماس|ساعت|یادم|یادآوری|(?:(?:یک|دو|سه|چهار|چار|پنج)[\s\u200c]*)?شنبه|جمعه|(?:call|remind|tomorrow|tonight|yesterday)\b|" +
        @"(?:on\s+)?(?:sun|mon|tues|wednes|thurs|fri|satur)day\b)");
    private static readonly Regex Spending = Pattern(@"خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:spent|paid|bought|tomans?|rials?)\b");
    private static readonly Regex Planning = Pattern(@"ساعت|تماس|زنگ|یادآوری|انجام|\b(?:call|remind|task)\b");
    private static readonly Regex Numbers = Pattern(@"[0-9][0-9,]*");
    private static readonly Regex BadAmount = Pattern(@"(?:[-−+./٫:]|\bminus\b|منفی)\s*[0-9]|[0-9][.٫:/][0-9]");
    private static readonly Regex Grouping = Pattern(@"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$");
    private const string Unit = @"(?:تومان|تومن|ریال|tomans?|rials?)\b";
    private static readonly Regex Units = Pattern(Unit);
    private static readonly Regex ScaleUnit = Pattern(@"^\s*(هزار|میلیون|thousand|million|k)?\s*(" + Unit + ")");
    private static readonly Regex FutureAction = Pattern(@"پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b");
    private static readonly Regex Completed = Pattern(@"دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b");
    /// <summary>With an amount, these announce a future purchase or payment.</summary>
    private static readonly Regex Intention = TextDates.Words(
        @"باید|می[\s\u200c]*خوا(?:م|هم|یم|هیم)|قراره|بخر(?:م|یم|ید)?|بد(?:م|هم|یم|هیم)|buy|must|should|(?:need|want|going|have)\s+to");
    /// <summary>Colloquial completed purchases. Needed only when the day alone does not show the direction.</summary>
    private static readonly Regex Settled = TextDates.Words("گرفتم|گرفتیم|زدم|زدیم|دادیم|خریدیم|کردیم|شد|cost");
    private static readonly Regex Negated = TextDates.Words(
        @"(?:ن(?:داد|خرید|کرد|پرداخت|گرفت)|نشد)\S*|didn['’]?t|did\s+not|haven['’]?t|have\s+not|never");
    private static readonly Regex Moved = TextDates.Words(
        @"واریز\S*|انتقال\S*|حواله\S*|برداشت\S*|کارت[\s\u200c]*به[\s\u200c]*کارت|به\s+(?:حساب|کارت)\S*",
        @"وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|گرفت|فرستاد)\S*|فروخت\S*",
        @"می[\s\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)",
        @"داد(?:ی|ید|ند|ن)?|(?:تومان|تومن|ریال|پول)\s+(?:(?:را|رو)\s+|(?:به|برای|از)\s+\S+\s+)?(?:گرفت|فرستاد|رسید|ریخت)\S*",
        @"(?:got|get|was|were|been)\s+paid|paid\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income",
        @"transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\s+(?:me|us)|got\s+[0-9][\s\S]*\s+from");
    private static readonly Regex Income = TextDates.Words(
        @"حقوق(?:م|ت|ش|مان|مون)?|دستمزد\S*|پاداش\S*|عیدی\S*|یارانه\S*|سود|درآمد\S*|مستمری\S*|دریافت\S*|salary|wages?|bonus");
    private static readonly Regex Happened = TextDates.Words("کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|" +
        "بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|called|met|had|went|spoke|talked");
    private static readonly Regex RemindMe = Pattern(@"\bremind me to\b");
    private static readonly Regex Spaces = Pattern(@"\s+");
    private static readonly Regex Phone = Pattern(@"^با (.+?) (?:تماس بگیرم|زنگ بزنم)$");

    public static IReadOnlyList<Suggestion> Parse(string text, DateTimeOffset capturedAt, string timeZone, string locale)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 4000 || text.Contains('\0') ||
            locale is not ("fa-IR" or "en") || string.IsNullOrWhiteSpace(timeZone) ||
            !TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var zone) || !zone.HasIanaId) return [];
        var local = TimeZoneInfo.ConvertTime(capturedAt, zone).DateTime;
        var today = DateOnly.FromDateTime(local);
        if (today.Year is < 1900 or > 2200) return [];

        var normalized = string.Create(text.Length, text, static (buffer, source) =>
        {
            for (int i = 0; i < source.Length; i++)
                buffer[i] = source[i] switch
                {
                    >= '۰' and <= '۹' => (char)('0' + source[i] - '۰'),
                    >= '٠' and <= '٩' => (char)('0' + source[i] - '٠'),
                    '٬' => ',', 'ي' => 'ی', 'ك' => 'ک', '\u00a0' or '\u202f' => ' ', _ => source[i]
                };
        });

        var result = new List<Suggestion>(2);
        foreach (var clause in Separator.Split(Joiner.Replace(normalized, "\n$1")))
        {
            var part = clause.Trim();
            if (part.Length == 0) continue;
            var when = TextDates.Read(part);
            // Never drop a clause or turn a reminder to pay into a completed purchase.
            if (Classify(part, when) is not { } expense || result.Count == 2) return [];
            var day = expense ? TextDates.ResolveDay(when, today, past: true) : TextDates.ResolveTaskDay(when, local);
            if (day is not { Year: >= 1900 and <= 2200 } date) return [];
            var draft = expense
                ? Purchase(when.WithoutDays) with { BusinessDay = date == today ? null : date }
                : Plan(part, when, date, timeZone);
            if (draft == null || result.Any(item => item.Intent == draft.Intent)) return [];
            result.Add(draft);
        }
        return result;
    }

    /// <summary>
    /// True for a completed expense and false for a task. Null means that the clause is unclear or cannot be
    /// represented. Never fall back to an expense.
    /// </summary>
    private static bool? Classify(string text, TextDates.When when)
    {
        var spent = Spending.IsMatch(text);
        var done = Completed.IsMatch(text);
        var planned = FutureAction.IsMatch(text) || (spent && Intention.IsMatch(text));
        if ((spent || planned) && Negated.IsMatch(text)) return null;
        if (spent && !planned)
        {
            if (Planning.IsMatch(text) || Moved.IsMatch(text) || (Income.IsMatch(text) && !done)) return null;
            // "Friday 200 tomans" can be a plan or a payment. A completed verb settles it.
            var open = when.Refs.Any(r => r is not TextDates.Offset or TextDates.Offset { Days: 0, Night: true });
            return open && !done && !Settled.IsMatch(text) ? null : true;
        }
        if (planned ? done : Happened.IsMatch(text)) return null;
        var dated = when.Refs.Any(r => r is not TextDates.Offset or TextDates.Offset { Days: > 0 }
            or TextDates.Offset { Days: 0, Night: true });
        if (!planned && !Planning.IsMatch(text) && !dated) return null;
        return when.Vague && when.Refs.Count == 0 ? null : false;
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

    private static Suggestion? Plan(string text, TextDates.When when, DateOnly date, string zone)
    {
        // Leave an unread time visible in the title.
        var title = Spaces.Replace(RemindMe.Replace(when.Title, " "), " ").Trim().TrimEnd('.', '!', '،').Trim();
        title = Phone.Replace(title.Length == 0 ? text : title, "تماس با $1");
        if (title.Length is 0 or > 240) return null;

        var fields = new Dictionary<string, string>
        {
            ["title"] = title,
            ["dueDate"] = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["timeZone"] = zone
        };
        if (when.Time is { } clock) fields["dueTime"] = clock.Time.ToString("HH:mm", CultureInfo.InvariantCulture);
        return new("CreateTask", fields, when.UnreadTime ? ["dueTime"] : []);
    }
}
