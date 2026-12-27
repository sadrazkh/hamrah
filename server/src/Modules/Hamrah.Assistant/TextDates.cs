using System.Globalization;
using System.Text.RegularExpressions;

namespace Hamrah.Assistant;

/// <summary>
/// Day and clock expressions of one clause. The rules are in docs/46-assistant.md and are repeated in dates.ts and
/// Dates.kt. tests/fixtures/persian-phrases.json keeps the three in step.
/// </summary>
internal static class TextDates
{
    internal abstract record Ref;
    internal sealed record Offset(int Days, bool Night) : Ref;
    internal sealed record Weekday(DayOfWeek Day, bool Past) : Ref;
    internal sealed record Dated(bool Jalali, int Day, int Month, int? Year) : Ref;
    /// <summary>Night marks 12 and 1 to 4 at night, which are after midnight.</summary>
    internal sealed record ClockTime(TimeOnly Time, bool Night);

    /// <summary>One read clause.</summary>
    /// <param name="Unreadable">The clause repeats, or names a day without one supported date.</param>
    /// <param name="Vague">Only matters for a task that names no other day, for example "weekly report".</param>
    /// <param name="Aimed">"For Friday" or "by Friday" never says when money was spent.</param>
    /// <param name="UnreadTime">A clock was present but has no single supported value.</param>
    /// <param name="After">Minutes from now, for example "in half an hour".</param>
    /// <param name="WithoutDays">The clause with every day expression removed.</param>
    internal sealed record When(IReadOnlyList<Ref> Refs, bool Unreadable, bool Vague, bool Aimed, ClockTime? Time,
        bool UnreadTime, string WithoutDays, string Title, int? After = null);

    private static Regex Pattern(string expression) => new(expression,
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);
    // \b treats Persian letters, combining marks and the half space as parts of a word in .NET.
    internal static Regex Words(params string[] expressions) => Pattern(@"\b(?:" + string.Join('|', expressions) + @")\b");

    private const string Gap = @"[\s\u200c]*";
    private const string Ezafe = @"[\u0654\u200c]*ی?\s*";
    private static readonly string[] Cardinals = ("یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده " +
        "شانزده هفده هجده نوزده بیست").Split(' ');
    private static readonly string Hours = string.Join('|', Cardinals.Take(12));
    private static readonly string[] JalaliMonths =
        "فروردین اردیبهشت خرداد تیر مرداد شهریور مهر آبان آذر دی بهمن اسفند".Split(' ');
    private const string Months = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|" +
        "sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
    private static readonly string[] PersianDays = ["یک", "دو", "سه", "چهار|چار", "پنج"];
    private static readonly string[] EnglishDays =
        ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    private static readonly string English = string.Join('|', EnglishDays);
    private static readonly string WeekdayName = $"(?:(?:{string.Join('|', PersianDays)}){Gap})?شنبه|جمعه|{English}";
    private const string DayParts = $"بعد{Gap}(?:از{Gap})?ظهر|بامداد|صبح|ظهر|عصر|غروب";
    private const string Part = $@"(?:{DayParts}|نیمه{Gap}شب|نصفه?{Gap}شب|شب|(?:in\s+the\s+|at\s+)?(?:morning|afternoon|evening|night))";
    private static readonly Regex AmountWord = Pattern(
        @"^\s*(?:هزار|میلیون|تومان|تومن|ریال|thousand|million|k\b|tomans?|rials?)");
    private static readonly Regex Night = Pattern("شب|night");
    private static readonly Regex Aim = Pattern(@"(?:برای|واسه|تا|for|by)\s");

    private static readonly Regex Repeated = Words(
        $@"هر\s+(?:(?:[0-9]+|چند|{string.Join('|', Cardinals)})\s+)?(?:روز|شب|صبح|ظهر|عصر|هفته|ماه|سال|ساعت|{WeekdayName})",
        $"(?:{WeekdayName}|شب|صبح|عصر){Gap}ها", "روزهای", @"روز\s+در\s+میان", $@"(?:روزی|هفته{Gap}ای)\s+[0-9]+",
        @"(?:every|each)\s+(?:[a-z0-9]+\s+)?(?:day|night|morning|afternoon|evening|week|month|year|hour|weekday)s?",
        $@"(?:every|each)\s+(?:other\s+)?(?:{English})", "everyday", $"(?:{English})s");
    private static readonly Regex Unsupported = Words(
        $"(?:هفته|ماه|سال){Ezafe}(?:بعدی?|آینده|دیگ[هر]|پیش|قبل|گذشته)", @"^این\s+(?:هفته|ماه|سال)",
        $"(?:روز|شب|ساعت|دقیقه){Ezafe}(?:بعدی?|آینده|دیگ[هر]|پیش|قبل)",
        $"(?:اوایل|اواسط|اواخر|نیمه|وسط|آخر){Ezafe}(?:{string.Join('|', JalaliMonths)})", $"چهارشنبه{Gap}سوری",
        @"[0-9]{1,2}\s+(?:محرم|صفر|رجب|شعبان|رمضان|شوال|ژانویه|فوریه|مارس|آوریل|ژوئن|ژوئیه|جولای|اوت|آگوست|سپتامبر|اکتبر|نوامبر|دسامبر)",
        "[0-9]{1,4}[/-][0-9]{1,2}[/-][0-9]{1,4}", $@"(?:next|coming)\s+(?:{English})",
        @"(?:next|last)\s+(?:week|weekend|month|year)",
        @"in\s+(?:an?\s+)?[a-z0-9]+\s+(?:minute|hour|day|week|month|year)s?",
        @"(?:minute|hour|day|week|month|year)s?\s+(?:ago|later|from\s+now)");
    private static readonly string Count = "[0-9]{1,3}|یه|" + string.Join('|', Cardinals);
    /// <summary>
    /// Groups: hours, half an hour, and a half, and a quarter, more minutes, minutes, a quarter, then the English ones.
    /// </summary>
    private static readonly Regex Soon = Words(
        $@"(?:(?:تا|برای|واسه|حدود)\s+)*(?:(?:({Count})|(نیم))\s+ساعت(?:\s+و\s+(?:(نیم)|(ربع))|\s+(?:و\s+)?({Count})\s+دقیقه)?|" +
        $@"({Count})\s+دقیقه|(?:(?:یک|یه)\s+)?(ربع))\s+دیگ[هر]",
        @"in\s+(?:(half\s+an\s+hour)|(an?|[0-9]{1,3})\s+(minute|hour)s?)");
    // "A day and two hours from now", "2-3 hours" or "in an hour and a half" says more than these rules read.
    private static readonly Regex CutBefore = Pattern($@"(?:[0-9]\s*[-–—/٫:.,]?|(?:^|\s)(?:و|یا|تا|{Count}))\s*$");
    // "At 10 three days from now" is a clock and a day.
    private static readonly Regex ClockBefore = Pattern(@"(?:ساعت|at)\s*[0-9]{1,2}(?::[0-9]{2})?\s*$");
    // "Three more days are left" is not a date.
    private static readonly Regex Remaining = Words("مونده|مانده|باقی|وقت|فرصت|مهلت");
    private static readonly Regex CutAfter = Pattern(@"^\s*(?:و|یا|and|or)\s");
    private static int MinutesAhead(Match match)
    {
        string Text(int group) => match.Groups[group].Value;
        int Value(int group) => Text(group).Length == 0 ? 0 : SpokenNumber(Text(group));
        if (Text(9) is { Length: > 0 } number)
            return (char.IsAsciiDigit(number[0]) ? Number(number) : 1) * (Text(10).ToLowerInvariant() == "hour" ? 60 : 1);
        if (Text(7).Length > 0) return 15;
        if (Text(6).Length > 0) return Value(6);
        return (Text(2).Length + Text(8).Length > 0 ? 30 : Value(1) * 60) +
            (Text(3).Length > 0 ? 30 : Text(4).Length > 0 ? 15 : Value(5));
    }

    // "Friday after lunch" is a normal day. "The Friday after" is not, because it can mean two dates.
    private static readonly Regex Following = Words(
        $@"(?:{WeekdayName}){Ezafe}(?:بعدی?|آینده|دیگ[هر])(\s+از\b)?");
    private static readonly Regex DayOfMonth = Words($"[0-9]{{1,2}}{Gap}ام", @"the\s+[0-9]{1,2}(?:st|nd|rd|th)");
    private static readonly Regex VagueDay = Words(
        "روزانه|هفتگی|ماهانه|ماهیانه|سالانه|daily|weekly|monthly|yearly|annually", @"یلدا|نوروز|عید|christmas|new\s+year",
        @"(?:این|اول|وسط|آخر|اوایل|اواخر|پایان|سر)\s+(?:هفته|ماه|سال|برج)", "[0-9]{1,2}/[0-9]{1,2}",
        @"this\s+(?:week|month|year)|weekend|end\s+of");

    private const string Lead = @"(?:(?:برای|واسه|تا|در|روز|تاریخ|این|on|by|for|this|the)\s+)*";
    /// <summary>Groups: part of day before, open start, day words, the expression's own groups, part of day after.</summary>
    private static Regex DayWords(string expression) => Pattern(
        $@"\b({Part}[\s\u200c]+)?((?:از|from|since|starting)\s+)?({Lead}(?:{expression}))([\s\u200c]+{Part})?\b");
    private static (Regex, Func<string[], Ref>) Day(string expression, int days, bool night = false) =>
        (DayWords(expression), _ => new Offset(days, night));
    private static readonly string SpokenDays = $@"(?:بیست|سی)\s+و\s+(?:{string.Join('|', Cardinals.Take(9))})|" +
        string.Join('|', Cardinals.Except(["یک", "نه"])) + "|سی";
    private const string Several = "[2-9]|[1-9][0-9]{1,2}";
    private static (Regex, Func<string[], Ref>) Away(string expression, int days) => (DayWords(expression), g =>
    {
        var number = g[0].Length > 0 ? g[0] : g[1];
        return new Offset(days * (number.ToLowerInvariant() is "a" or "an" ? 1 : SpokenNumber(number)), false);
    });
    /// <summary>
    /// "Three days from now". "یه روز دیگه" means some other day, and "نه" before "روز" can mean no, so both need review.
    /// </summary>
    private static readonly (Regex Pattern, Func<string[], Ref> Read)[] Later =
    [
        Away($"({Several}|{SpokenDays}){Gap}روز{Ezafe}دیگ[هر]", 1),
        Away($"([1-9][0-9]{{0,2}}|یک|یه|{SpokenDays}){Gap}هفته{Ezafe}دیگ[هر]", 7),
        Away($@"in\s+({Several})\s+days|({Several})\s+days\s+from\s+now", 1),
        Away(@"in\s+(an?|[1-9][0-9]{0,2})\s+weeks?|(an?|[1-9][0-9]{0,2})\s+weeks?\s+from\s+now", 7),
    ];
    private static readonly (Regex Pattern, Func<string[], Ref> Read)[] Rules =
    [
        .. Later,
        (DayWords($@"([0-9]{{1,2}}|(?:(?:بیست|سی)\s+و\s+)?(?:{string.Join('|', Cardinals)}|سو|سی|اول))(?:{Gap}ام|م)?\s+" +
            $@"({string.Join('|', JalaliMonths)})(?:{Gap}ماه)?(?:\s+(?:سال\s+)?(1[34][0-9]{{2}}))?"),
            g => new Dated(true, SpokenNumber(g[0]), Array.IndexOf(JalaliMonths, g[1]) + 1, Year(g[2]))),
        (DayWords($@"(?:({Months})\s+([0-9]{{1,2}})(?:st|nd|rd|th)?|([0-9]{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({Months}))" +
            @"(?:\s+((?:19|20)[0-9]{2}))?"),
            g => new Dated(false, Number(g[1] + g[2]), "janfebmaraprmayjunjulaugsepoctnovdec".IndexOf(
                (g[0] + g[3])[..3].ToLowerInvariant(), StringComparison.Ordinal) / 3 + 1, Year(g[4]))),
        Day($@"پس{Gap}فردا|day\s+after\s+tomorrow", 2),
        Day("فردا|tomorrow", 1),
        Day($"پری{Gap}شب", -2, true),
        Day($@"پری{Gap}روز|day\s+before\s+yesterday", -2),
        Day(@"دیشب|last\s+night", -1, true),
        Day("دیروز|yesterday", -1),
        Day("امشب|tonight", 0, true),
        Day("امروز|today", 0),
        (DayWords($@"(last\s+)?({WeekdayName})(?:{Ezafe}(گذشته|پیش|قبلی))?"),
            g => new Weekday(ReadWeekday(g[1]), g[0].Length + g[2].Length > 0)),
    ];

    private static int Number(string text) => int.Parse(text, NumberStyles.None, CultureInfo.InvariantCulture);
    private static int? Year(string text) => text.Length == 0 ? null : Number(text);
    private static readonly Regex NumberJoin = Pattern(@"\s+و\s+");
    private static int SpokenNumber(string text) => char.IsAsciiDigit(text[0]) ? Number(text)
        : NumberJoin.Split(text).Sum(word => word switch
        { "اول" or "یه" => 1, "سو" => 3, "سی" => 30, _ => Array.IndexOf(Cardinals, word) + 1 });
    private static readonly Regex Shanbe = Pattern(Gap + "شنبه$");
    private static DayOfWeek ReadWeekday(string name)
    {
        var index = Array.IndexOf(EnglishDays, name.ToLowerInvariant());
        if (index >= 0) return (DayOfWeek)index;
        if (name == "جمعه") return DayOfWeek.Friday;
        var prefix = Shanbe.Replace(name, "");
        return prefix.Length == 0 ? DayOfWeek.Saturday
            : (DayOfWeek)Array.FindIndex(PersianDays, d => d.Split('|').Contains(prefix));
    }

    private const string Meridiem = @"[ap]\.?m\.?";
    private static readonly Regex Clocks = Pattern(
        $@"\b(?:(?:({Part})[\s\u200c]+)?(?:حدود\s+)?(?:ساعت\s*([0-9:]+|(?:{Hours})\b)|at\s+([0-9:]+))" +
        $@"(?:[\s\u200c]*({Part}\b|{Meridiem}))?|" +
        // Without the word "hour" a bare "3 شب" can also mean three nights, so night is not accepted here.
        $@"([0-9]{{1,2}}(?::[0-9]{{2}})?)\s*((?:{DayParts}|in\s+the\s+(?:morning|afternoon|evening))\b|{Meridiem}))");
    private static readonly Regex Continued = Pattern(
        @"^\s*(?:[-–—/٫:.,]\s*[0-9]|(?:(?:to|or|and|تا|یا|و)\s+)?(?:نیم|ربع)\b|" +
        $@"(?:to|or|and|تا|یا|و)\s+(?:[0-9]|(?:{Hours})\b)|(?:am|pm|{Part})\b)");
    private static readonly Regex Glued = Pattern(@"^\w");
    private static readonly Regex ClockText = Pattern("^([0-9]{1,2})(?::([0-9]{2}))?$");
    private static readonly Regex Marks = Pattern(@"[\s\u200c.]");
    private static readonly Regex Spaces = Pattern(@"\s+");

    /// <summary>The 24-hour value of a clock hour in one part of the day, or null if people do not say that.</summary>
    private static int? HourIn(string name, int hour)
    {
        var word = Marks.Replace(name, "").ToLowerInvariant();
        var half = hour % 12;
        bool Has(params string[] values) => values.Any(v => word.Contains(v, StringComparison.Ordinal));
        if (Night.IsMatch(word))
            return hour > 12 ? null : half < 5 ? half
                : word == "شب" || word.EndsWith("night", StringComparison.Ordinal) ? half + 12 : null;
        if (word == "بامداد") return hour <= 12 ? half : null;
        if (hour is < 1 or > 12) return null;
        if (Has("am", "صبح", "morning")) return half;
        if (word == "ظهر") return hour == 11 ? 11 : half < 4 ? half + 12 : null;
        return hour == 12 && Has("عصر", "غروب", "evening") ? null : half + 12;
    }

    private static ClockTime? ReadClock(string text, int stop, string value, IReadOnlyCollection<string> parts)
    {
        var rest = text[stop..];
        if (Glued.IsMatch(rest) || Continued.IsMatch(rest)) return null;
        var spoken = Array.IndexOf(Cardinals, value) + 1;
        var match = ClockText.Match(spoken > 0 ? spoken.ToString(CultureInfo.InvariantCulture) : value);
        if (!match.Success) return null;
        var first = Number(match.Groups[1].Value);
        var minute = match.Groups[2].Success ? Number(match.Groups[2].Value) : 0;
        if (first > 23 || minute > 59) return null;
        var hours = parts.Select(part => HourIn(part, first)).Distinct().ToArray();
        if (hours.Length > 1 || (hours.Length == 1 && hours[0] == null)) return null;
        var hour = hours.Length == 1 ? hours[0]!.Value : first;
        return new(new TimeOnly(hour, minute), hour < 5 && parts.Any(Night.IsMatch));
    }

    private static string Without(string text, IEnumerable<(int From, int To)> spans)
    {
        foreach (var (from, to) in spans.OrderByDescending(s => s.From)) text = text[..from] + " " + text[to..];
        return Spaces.Replace(text, " ").Trim();
    }

    /// <summary>Reads a normalized clause.</summary>
    internal static When Read(string text)
    {
        List<Ref> refs = [];
        List<string> parts = [];
        List<(int, int)> days = [], spare = [];
        var next = Following.Match(text);
        var aimed = false;
        var rest = text;
        var soon = Soon.Matches(text).ToArray();
        foreach (var match in soon)
        {
            spare.Add((match.Index, match.Index + match.Length));
            rest = rest[..match.Index] + new string(' ', match.Length) + rest[(match.Index + match.Length)..];
        }
        var named = Later.Aggregate(rest, (left, rule) => rule.Pattern.Replace(left, " "));
        var unreadable = Repeated.IsMatch(rest) || Unsupported.IsMatch(named) || (named != rest && Remaining.IsMatch(rest)) ||
            (next.Success && !next.Groups[1].Success) ||
            soon.Length > 1 || soon.Any(m => CutBefore.IsMatch(text[..m.Index]) || CutAfter.IsMatch(text[(m.Index + m.Length)..]));
        foreach (var (pattern, read) in Rules)
            foreach (Match match in pattern.Matches(rest))
            {
                var groups = match.Groups.Cast<Group>().Select(g => g.Value).ToArray();
                var (before, open, body, after) = (groups[1], groups[2], groups[3], groups[^1]);
                var from = match.Index + before.Length;
                var to = from + open.Length + body.Length;
                var found = read(groups[4..^1]);
                refs.Add(found);
                days.Add((from, to));
                if (before.Length > 0) { parts.Add(before.Trim()); spare.Add((match.Index, from)); }
                if (after.Length > 0) { parts.Add(after.Trim()); spare.Add((to, to + after.Length)); }
                if (found is Offset { Night: true }) parts.Add("شب");
                aimed |= Aim.IsMatch(body);
                var stop = match.Index + match.Length;
                if (Later.Any(rule => rule.Pattern == pattern))
                    unreadable |= (CutBefore.IsMatch(text[..match.Index]) && !ClockBefore.IsMatch(text[..match.Index])) ||
                        CutAfter.IsMatch(text[stop..]);
                // "شب جمعه" is the eve of Friday to some people and Friday night to others.
                unreadable |= open.Length > 0 || (found is Weekday && Night.IsMatch(before)) ||
                    (found is Dated { Year: not null } && AmountWord.IsMatch(rest[stop..]));
                rest = rest[..match.Index] + new string(' ', match.Length) + rest[stop..];
            }
        unreadable |= DayOfMonth.IsMatch(rest);

        var clocks = Clocks.Matches(rest).Where(m => !m.Groups[5].Success || m.Index == 0 ||
            !".,:/٫−-".Contains(rest[m.Index - 1])).ToArray();
        unreadable |= soon.Length > 0 && (refs.Count > 0 || clocks.Length > 0);
        ClockTime? time = null;
        if (clocks is [var clock])
        {
            var own = new[] { 1, 4, 6 }.Where(i => clock.Groups[i].Success).Select(i => clock.Groups[i].Value);
            time = ReadClock(rest, clock.Index + clock.Length,
                clock.Groups[2].Value + clock.Groups[3].Value + clock.Groups[5].Value, [.. parts, .. own]);
            if (time != null) spare.Add((clock.Index, clock.Index + clock.Length));
        }
        var title = Without(text, time != null || soon.Length > 0 ? days.Concat(spare)
            : days.Where((_, i) => refs[i] is not Offset { Night: true }));
        return new(refs, unreadable, VagueDay.IsMatch(rest), aimed, time, clocks.Length > 0 && time == null,
            Without(text, days), title, soon.Length > 0 ? MinutesAhead(soon[0]) : null);
    }

    private static readonly PersianCalendar Persian = new();
    private static DateOnly? Date(Dated value, int year)
    {
        if (value.Month is < 1 or > 12 || value.Day < 1 || value.Day > (value.Jalali
            ? Persian.GetDaysInMonth(year, value.Month) : DateTime.DaysInMonth(year, value.Month))) return null;
        return value.Jalali ? new DateOnly(year, value.Month, value.Day, Persian) : new(year, value.Month, value.Day);
    }

    private static DateOnly? Resolve(Dated value, DateOnly today, bool past)
    {
        if (value.Year is { } stated) return Date(value, stated);
        var year = value.Jalali ? Persian.GetYear(today.ToDateTime(TimeOnly.MinValue)) : today.Year;
        var all = new[] { year - 1, year, year + 1 }.Select(y => Date(value, y)).OfType<DateOnly>().ToArray();
        DateOnly? last = all.Where(d => d <= today).Select(d => (DateOnly?)d).LastOrDefault();
        DateOnly? next = all.Where(d => d >= today).Select(d => (DateOnly?)d).FirstOrDefault();
        var (chosen, other) = past ? (last, next) : (next, last);
        int Distance(DateOnly d) => Math.Abs(d.DayNumber - today.DayNumber);
        if (chosen is not { } result || Distance(result) > 365) return null;
        // "I paid on the 15th", said on the 3rd, is more likely a slip than a payment from last year.
        return past && result != today && other is { } near && Distance(near) <= 30 ? null : result;
    }

    /// <summary>The one day that the clause names, today if it names none, or null if it needs review.</summary>
    internal static DateOnly? ResolveDay(When when, DateOnly today, bool past)
    {
        if (when.Unreadable || (past && (when.Aimed || when.After != null))) return null;
        var weekdays = when.Refs.OfType<Weekday>().ToArray();
        if (!past && weekdays.Any(w => w.Past)) return null;
        var named = weekdays.Select(w => w.Day).Distinct().ToArray();
        var fixedDays = when.Refs.Where(r => r is not Weekday)
            .Select(r => r is Offset o ? today.AddDays(o.Days) : Resolve((Dated)r, today, past)).Distinct().ToArray();
        if (named.Length > 1 || fixedDays.Length > 1) return null;
        DateOnly result;
        if (fixedDays.Length == 1)
        {
            if (fixedDays[0] is not { } day || (named.Length == 1 && day.DayOfWeek != named[0])) return null;
            result = day;
        }
        else if (named.Length == 0) result = today;
        else
        {
            var ahead = ((int)named[0] - (int)today.DayOfWeek + 7) % 7;
            result = today.AddDays(past ? ahead - 7 : ahead == 0 ? 7 : ahead);
        }
        return (past ? result <= today : result >= today) ? result : null;
    }

    /// <summary>The calendar day of a task, or null if it needs review.</summary>
    internal static DateOnly? ResolveTaskDay(When when, DateTime local)
    {
        // "Tomorrow at 2 at night" can mean two dates. Tonight and no day at all mean the next such hour.
        if (when.Time is { Night: true } && when.Refs.Any(r => r is not Offset { Days: 0, Night: true })) return null;
        var today = DateOnly.FromDateTime(local);
        if (ResolveDay(when, today, false) is not { } result) return null;
        if (when.Time is not { } clock) return result;
        var ahead = clock.Time >= new TimeOnly(local.Hour, local.Minute);
        if (clock.Night) return ahead ? result : result.AddDays(1);
        // Today's own weekday name means today while the hour is still ahead.
        return ahead && result == today.AddDays(7) && when.Refs.All(r => r is Weekday) ? today : result;
    }
}
