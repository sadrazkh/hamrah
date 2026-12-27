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
        @"(?:ن(?:داد|خرید|کرد|پرداخت|گرفت|ریخت|رسید|فرستاد)|نشد)\S*|didn['’]?t|did\s+not|haven['’]?t|have\s+not|never");
    // A bank as the receiver means a transfer between own accounts. Bank names that are also first names are left out.
    private const string Bank = @"(?:(?:حساب|کارت|بانک)\s+)?(?:ملت|ملی|صادرات|تجارت|سپه|پاسارگاد|پارسیان|رفاه|مسکن|کشاورزی|آینده|رسالت|اقتصاد|کارآفرین|گردشگری|ویپاد|باجه|بلو(?:[\s\u200c]*بانک)?)";
    private static readonly Regex Moved = TextDates.Words(
        @"به\s+" + Bank + @"\s(?:[\s\S]*\s)?(?:زدم|زدیم)|(?:زدم|زدیم)\s+به\s+" + Bank,
        @"واریز\S*|انتقال\S*|حواله\S*|برداشت\S*|کارت[\s\u200c]*به[\s\u200c]*کارت|به\s+(?:حساب|کارت)\S*",
        @"وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|گرفت|فرستاد)\S*|فروخت\S*|برگشت\S*|اومد|آمد|ریخت(?:ن|ند)?|(?:اجاره|کرایه|خسارت)\S*\s+(?:[\s\S]*\s)?(?:گرفتم|گرفتیم)",
        @"می[\s\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)",
        @"داد(?:ی|ید|ند|ن)?|پرداخت\s+کرد(?:ن|ند)?|(?:تومان|تومن|ریال|پول)\s+(?:(?:را|رو)\s+|(?:به|برای|از)\s+\S+\s+)?(?:گرفت|فرستاد|رسید|ریخت)\S*",
        @"(?:got|get|was|were|been)\s+paid|paid\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income",
        @"transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\s+(?:me|us)|got\s+[0-9][\s\S]*\s+from");
    private static readonly Regex Income = TextDates.Words(
        @"حقوق(?:م|ت|ش|مان|مون)?|دستمزد\S*|پاداش\S*|عیدی\S*|یارانه\S*|سود(?:م|ش|مون|مان)?|درآمد\S*|مستمری\S*|دریافت\S*|salary|wages?|bonus");
    // Money that has arrived. A completed verb is required, so a plan, a habit or a condition never counts as income.
    private const string Wage = "(?:حقوق|دستمزد|پاداش|عیدی|یارانه|مستمری|سود|درآمد|جایزه|فروش)";
    private const string My = @"\u200c?(?:ا?م|مو|مان|مون|مونو)";
    // An unclear amount stays in words, so "twenty or thirty thousand toman" must count as money too.
    private const string Sum = @"[0-9][0-9,]*(?:\s*(?:هزار|میلیون))?(?:\s*(?:تومان|تومن|ریال))?|\S+\s+(?:تومان|تومن|ریال)";
    private const string Counted = "(?:" + Sum + "|پول)";
    private const string Wired = @"(?:واریز|حواله|پرداخت|انتقال|کارت[\s\u200c]*به[\s\u200c]*کارت)\s+(?:کرد(?:ن|ند)?|شد)";
    private static readonly Regex Wages = TextDates.Words(Wage + "(?:" + My + ")?|salary|wages?|bonus");
    private static readonly Regex Landed = TextDates.Words(
        @"گرفتم|گرفتیم|رسید|اومد|آمد|نشست|شد|داشتم|داشتیم|(?:was|were|got)\s+(?:paid|deposited)|came|arrived|received|got");
    private static readonly Regex ToMe = TextDates.Words(Wage + My,
        @"بهم|بهمون|بهمان|به\s+(?:من|ما)|(?:به|تو|توی|در|رو|روی)\s+(?:حساب|کارت)(?:" + My + @"|\s+(?:من|ما))");
    private static readonly Regex Given = TextDates.Words("(?:داد|ریخت|فرستاد|زد)(?:ن|ند)?|رسید|اومد|آمد|نشست", Wired);
    private static readonly Regex ForMe = TextDates.Words(@"برا(?:م|مون|مان)|واس(?:م|مون)|(?:برای|واسه)\s+(?:من|ما)");
    private static readonly Regex Poured = TextDates.Words(
        "ریخت(?:ن|ند)?|(?:" + Counted + @"\s+(?:(?:را|رو)\s+)?(?:برا(?:م|مون|مان)\s+)?)فرستاد(?:ن|ند)?", Wired);
    /// <summary>Somebody else deposited or returned money and names no receiver, so the writer received it.</summary>
    private static readonly Regex Unaddressed = TextDates.Words(
        @"(?:واریز|حواله)\s+کرد(?:ن|ند)?|واریز\s+شد|ریخت(?:ن|ند)?|پس\s+داد(?:ن|ند)?|نشست");
    private static readonly Regex Receiver = TextDates.Words(
        @"(?:به|برای|واسه)\s+\S+|(?:تو|توی|رو|روی)\s+(?:حساب|کارت)\S*|(?:برا|به|واس)(?:ش|شون|شان|ت|تون|تان)");
    private static readonly Regex Billed = TextDates.Words(
        @"(?:قسط|قبض|شهریه|اجاره|کرایه|شارژ|مالیات|بیمه|قیمت|نرخ|دلار|یورو|سکه|طلا|بورس|سهام)\S*");
    /// <summary>"My boss gave 5 million" names a payer and an amount and nothing else, so the writer received it.</summary>
    private static readonly Regex Gave = Pattern(@"^(\S+(?:\s+\S+){0,2})\s+(?:" + Sum +
        @")\s+(?:(?:را|رو)\s+)?(?:داد|پرداخت\s+کرد)(?:ن|ند)?[.!]?$");
    /// <summary>An object, a question, a bank or somebody's place before the amount changes who paid whom.</summary>
    private static readonly Regex NotPayer = TextDates.Words(
        @"را|رو|کی|چی|چه|کدوم|کدام|بانک\S*|من|ما|خودم|خودمون|جای|جام|بجای|عوض");
    // Card to card holds the words "to card", so it is read as a deposit before the receiver is looked for.
    private static readonly Regex CardToCard = Pattern(@"کارت[\s\u200c]*به[\s\u200c]*کارت");
    // "He paid what he owed me" is money received. "He gave me a loan" is not.
    private static readonly Regex Claim = TextDates.Words(
        @"طلب(?:م|مون|مان)\S*(?:\s+\S+){0,8}\s+داد(?:ن|ند)?|(?:قرض|بدهی)(?:م|ش|مون|مان|شون|شان)\S*(?:\s+\S+){0,8}\s+داد(?:ن|ند)?",
        @"(?:قرض|بدهی)(?:و|\s+(?:را|رو))?\s+پس\s+داد(?:ن|ند)?|(?:paid|gave)\s+(?:me|us)\s+back");
    /// <summary>Money that the person sent to somebody else. A transfer to an own account is not an expense.</summary>
    private static readonly Regex Sent = TextDates.Words(
        @"(?:ریخت|فرستاد|(?:واریز|حواله)\s+کرد|انتقال\s+داد)(?:م|یم)|(?:حساب|کارت)\s[\s\S]*\sزد(?:م|یم)");
    private static readonly Regex FromMine = TextDates.Words(@"از\s+(?:حساب|کارت)(?:م|مون|مان)");
    private static readonly Regex Owned = TextDates.Words(@"به\s+" + Bank,
        @"(?:برای|واسه|به)\s+(?:خود|صندوق|بانک|کیف|سپرده|سرمایه)\S*|(?:حساب|کارت)(?:م|مون|مان|ها\S*)",
        @"(?:حساب|کارت)\s+(?:\S*(?:م|مون|مان)|دیگ\S*|بانک\S*|خود\S*|سپرده\S*|پس\S*|واریز|حواله|پول|[0-9]\S*)");
    private static readonly Regex Lent = TextDates.Words(@"وام\S*|قرض\S*|بدهی\S*|طلب\S*|نسیه|امانت\S*|پس[\s\u200c]*انداز\S*",
        @"پس\s+(?:داد|فرستاد)\S*|اگه|اگر|وقتی|ماهانه|ماهیانه");
    private static readonly Regex Received = TextDates.Words(
        "فروخت(?:م|یم)|sold", @"برا(?:م|مون|مان)\s(?:[\s\S]*\s)?" + Wired,
        @"دریافت\s+کرد(?:م|یم)|درآورد(?:م|یم)|(?:کار|سود)\s+کرد(?:م|یم)",
        @"پول(?:م|مو|مون|مونو|مان)\s+(?:(?:را|رو)\s+)?داد(?:ن|ند)?",
        @"(?:حقوق|دستمزد|پاداش|عیدی|یارانه)(?:\s+این\s+ماه)?\s+(?:را|رو)\s+(?:داد|ریخت|واریز\s+کرد)(?:ن|ند)?",
        @"پول\S*\s+(?:\S+\s+)?(?:(?:را|رو)\s+)?(?:گرفتم|گرفتیم)|پول\S*\s+(?:\S+\s+)?(?:\S+\s+)?(?:اومد|آمد|رسید)",
        // "Got 50 thousand from Ali" is money. "Got bread for 50 thousand" is a purchase, so nothing may stand before it.
        @"^(?:من\s+)?(?:از\s+\S+\s+" + Counted + "|" + Counted + @"\s+(?:(?:را|رو)\s+)?از\s+\S+|" + Counted +
            @"\s+بابت\s[\s\S]*)\s+(?:(?:را|رو|هدیه|کادو|اجاره|کرایه|خسارت)\s+)?(?:گرفتم|گرفتیم|رسید)",
        @"^(?:درآمد(?:م|مون|مان)?|دریافتی|income)[\s:][\s\S]*[0-9]",
        @"(?:got|was|were)\s+paid|paid\s+(?:me|us)|(?:gave|sent)\s+(?:me|us)\s+(?:[0-9][0-9,]*|money)|received\s+from",
        @"(?:received|earned|made)\s+(?:[0-9][0-9,]*|money)|got\s+(?:[0-9][\s\S]*|money)\s+from");
    /// <summary>"I worked" is only about money when an amount stands next to it.</summary>
    private static readonly Regex NeedsAmount = TextDates.Words(@"(?:دریافت|کار|سود)\s+کرد(?:م|یم)|درآورد(?:م|یم)|received\s+from");
    private static readonly Regex Cash = Pattern("[0-9]{3,}|پول|هزار|میلیون|تومان|تومن|ریال");
    private static readonly Regex NotIncome = TextDates.Words(
        @"وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد(?:م|یم)|(?:گرفت|فرستاد)\S*)|برداشت\S*",
        @"عابر\S*|خودپرداز|از\s+(?:بانک|حساب|کارت)\S*|تخفیف\S*|هزینه\S*|خرج\S*|خرید(?:م|یم|ن|ند)?|(?:داد|پرداخت\s+کرد)(?:م|یم)",
        @"ضرر\S*|جریمه\S*|اگه|اگر|وقتی|ماهانه|ماهیانه|loans?|borrowed|lent|owed?|debt|repaid|back|refund(?:ed)?|discount",
        @"spent|bought|(?:i|and|then)\s+paid|if|when|once|monthly");
    private static readonly Regex Question = Pattern("[?؟]");
    private static readonly Regex Happened = TextDates.Words("کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|" +
        "بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|called|met|had|went|spoke|talked");
    /// <summary>Such a clause changes the meaning of the clauses beside it.</summary>
    private static readonly Regex Condition = TextDates.Words("اگه|اگر|وقتی|if|when|once|unless");
    private static readonly Regex Rial = Pattern(@"ریال|rial");
    private static readonly Regex RemindMe = Pattern(@"\bremind me to\b");
    private static readonly Regex Spaces = Pattern(@"\s+");
    private static readonly Regex Phone = Pattern(@"^با (.+?) (?:تماس بگیرم|زنگ بزنم)$");

    public static IReadOnlyList<Suggestion> Parse(string text, DateTimeOffset capturedAt, string timeZone, string locale)
    {
        if (Open(text, capturedAt, timeZone, locale) is not var (zone, local)) return [];
        var today = DateOnly.FromDateTime(local);
        var result = new List<Suggestion>(2);
        foreach (var part in Clauses(text))
        {
            var when = TextDates.Read(part);
            // Never drop a clause or turn a reminder to pay into a completed purchase. The connected review does not show
            // the message, so unlike the guest clients this cannot propose a part of it and point at the rest.
            if (Classify(part, when) is not { } expense || result.Count == 2) return [];
            var day = expense ? TextDates.ResolveDay(when, today, past: true) : TextDates.ResolveTaskDay(when, local);
            if (!expense && when.After is { } minutes && day != null)
            {
                var due = TimeZoneInfo.ConvertTime(capturedAt.AddMinutes(minutes), zone).DateTime;
                day = DateOnly.FromDateTime(due);
                when = when with { Time = new(new TimeOnly(due.Hour, due.Minute), false) };
            }
            if (day is not { Year: >= 1900 and <= 2200 } date) return [];
            var draft = expense
                ? Purchase(when.WithoutDays) with { BusinessDay = date == today ? null : date }
                : Plan(part, when, date, timeZone);
            if (draft == null || result.Any(item => item.Intent == draft.Intent)) return [];
            result.Add(draft);
        }
        return result;
    }

    private static (TimeZoneInfo Zone, DateTime Local)? Open(string text, DateTimeOffset at, string timeZone, string locale)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 4000 || text.Contains('\0') ||
            locale is not ("fa-IR" or "en") || string.IsNullOrWhiteSpace(timeZone) ||
            !TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var zone) || !zone.HasIanaId) return null;
        var local = TimeZoneInfo.ConvertTime(at, zone).DateTime;
        return local.Year is < 1900 or > 2200 ? null : (zone, local);
    }

    private static IEnumerable<string> Clauses(string text) =>
        Separator.Split(Joiner.Replace(Normalize(text), "\n$1"))
            .Select(clause => Normalize(SpokenNumbers.Rewrite(clause.Trim(), typed: true))).Where(part => part.Length > 0);

    /// <summary>Whole rials of an amount that a person types as a correction, or null without an explicit unit.</summary>
    public static string? Amount(string text) =>
        Parse("Spent " + text, DateTimeOffset.UnixEpoch, "Asia/Tehran", "en") is [{ Intent: "RecordExpense" } found]
            ? found.Payload.GetValueOrDefault("amount") : null;

    /// <summary>
    /// The first income of a message, for a channel that asks the person itself. Parse never returns one, because its
    /// drafts reach clients that would show it as an expense. A null day means the day of the capture.
    /// </summary>
    public static (string Title, DateOnly? Day, string? Amount, string[] Others)? ReadIncome(string text,
        DateTimeOffset capturedAt, string timeZone, string locale)
    {
        if (Open(text, capturedAt, timeZone, locale) is not var (_, local)) return null;
        var today = DateOnly.FromDateTime(local);
        (string Title, DateOnly? Day, string? Amount)? found = null;
        List<string> rest = [];
        foreach (var part in Clauses(text))
        {
            var when = TextDates.Read(part);
            var day = IsIncome(part, when) ? TextDates.ResolveDay(when, today, past: true) : null;
            if (day is not { Year: >= 1900 } date)
            {
                // A condition or a lone "every month" can change the meaning of the income beside it.
                if (Condition.IsMatch(part) || (when.Unreadable && Spaces.Split(part).Length < 4)) return null;
                rest.Add(part);
            }
            else if (found != null) rest.Add(part);
            else
            {
                var amount = Purchase(when.WithoutDays).Payload.GetValueOrDefault("amount");
                // People leave out "thousand". Below 1,000 tomans the person has to say which amount was meant.
                if (amount is { Length: < 5 } && !Rial.IsMatch(part)) amount = null;
                found = (when.WithoutDays.TrimEnd('.', '!'), date == today ? null : date, amount);
            }
        }
        return found is var (title, on, irr) ? (title, on, irr, [.. rest]) : null;
    }

    private static string Normalize(string text) => string.Create(text.Length, text, static (buffer, source) =>
    {
        for (int i = 0; i < source.Length; i++)
            buffer[i] = source[i] switch
            {
                >= '۰' and <= '۹' => (char)('0' + source[i] - '۰'),
                >= '٠' and <= '٩' => (char)('0' + source[i] - '٠'),
                '٬' => ',', 'ي' => 'ی', 'ك' => 'ک', '\u00a0' or '\u202f' => ' ', _ => source[i]
            };
    });

    private static bool IsIncome(string source, TextDates.When when)
    {
        var text = Claim.Replace(source, " ");
        if (NotIncome.IsMatch(text) || Negated.IsMatch(text) || Intention.IsMatch(text) || FutureAction.IsMatch(text) ||
            Planning.IsMatch(text) || Question.IsMatch(text)) return false;
        var priced = Cash.IsMatch(source);
        if (Claim.IsMatch(source) || (priced && ForMe.IsMatch(text) && Poured.IsMatch(text))) return true;
        var plain = CardToCard.Replace(text, "واریز");
        if (priced && !Receiver.IsMatch(plain) && !Billed.IsMatch(plain))
        {
            if (Unaddressed.IsMatch(plain)) return true;
            var payer = Gave.Match(when.WithoutDays);
            if (payer.Success && !NotPayer.IsMatch(payer.Groups[1].Value) && !ForMe.IsMatch(plain)) return true;
        }
        var wage = Wages.IsMatch(text);
        return (Received.IsMatch(when.WithoutDays.Trim()) && (priced || !NeedsAmount.IsMatch(text))) ||
            (wage && Landed.IsMatch(text)) || (ToMe.IsMatch(text) && Given.IsMatch(text) && (priced || wage));
    }

    private static bool IsSent(string source)
    {
        var text = FromMine.Replace(CardToCard.Replace(source, "واریز"), " ");
        return Cash.IsMatch(text) && Sent.IsMatch(text) && Receiver.IsMatch(text) && !Owned.IsMatch(text) &&
            !Lent.IsMatch(text) && !Negated.IsMatch(text) && !Intention.IsMatch(text) && !FutureAction.IsMatch(text) &&
            !Planning.IsMatch(text) && !Question.IsMatch(text);
    }

    /// <summary>
    /// True for a completed expense and false for a task. Null means that the clause is unclear or cannot be
    /// represented. Never fall back to an expense.
    /// </summary>
    private static bool? Classify(string text, TextDates.When when)
    {
        // Released clients label every money draft as an expense, so income stays unread here. See docs/46-assistant.md.
        if (IsIncome(text, when)) return null;
        if (IsSent(text)) return true;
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
        var dated = when.After != null || when.Refs.Any(r => r is not TextDates.Offset or TextDates.Offset { Days: > 0 }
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
