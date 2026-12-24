using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Hamrah.Assistant;

/// <summary>
/// Rewrites Persian number words as digits only where the meaning is certain. Same rules as the Android
/// SpokenNumbers.kt and the web spokenNumbers.ts. Every rule has a case in tests/fixtures/spoken-numbers.json, which
/// all three replay.
/// </summary>
public static class SpokenNumbers
{
    private const string Half = "نیم";
    private const string Quarter = "ربع";
    private const string And = "و";
    private const string Hour = "ساعت";
    private const string Minute = "دقیقه";
    private const string NineOrNo = "نه";

    private static Dictionary<string, int> Words(params (string Names, int Value)[] groups) =>
        groups.SelectMany(g => g.Names.Split(' ').Select(name => (name, g.Value))).ToDictionary(p => p.name, p => p.Value);

    private static readonly Dictionary<string, int> Units = Words(("یک یه", 1), ("دو", 2), ("سه", 3), ("چهار چار", 4),
        ("پنج", 5), ("شش شیش", 6), ("هفت", 7), ("هشت", 8), ("نه", 9));
    private static readonly Dictionary<string, int> Teens = Words(("ده", 10), ("یازده", 11), ("دوازده", 12), ("سیزده", 13),
        ("چهارده", 14), ("پانزده پونزده", 15), ("شانزده شونزده", 16), ("هفده هیفده", 17), ("هجده هیجده", 18), ("نوزده", 19));
    private static readonly Dictionary<string, int> Tens = Words(("بیست", 20), ("سی", 30), ("چهل", 40), ("پنجاه", 50),
        ("شصت", 60), ("هفتاد", 70), ("هشتاد", 80), ("نود", 90));
    private static readonly Dictionary<string, int> Hundreds = Words(("صد یکصد", 100), ("دویست", 200), ("سیصد", 300),
        ("چهارصد", 400), ("پانصد پونصد", 500), ("ششصد شیشصد", 600), ("هفتصد", 700), ("هشتصد", 800), ("نهصد", 900));
    private static readonly Dictionary<string, int> Scales = Words(("هزار", 1_000), ("میلیون ملیون", 1_000_000),
        ("میلیارد ملیارد", 1_000_000_000));
    private static readonly Dictionary<string, int> Ordinals = Words(("اول یکم", 1), ("دوم", 2), ("سوم", 3), ("چهارم", 4),
        ("پنجم", 5), ("ششم", 6), ("هفتم", 7), ("هشتم", 8), ("نهم", 9), ("دهم", 10), ("یازدهم", 11), ("دوازدهم", 12),
        ("سیزدهم", 13), ("چهاردهم", 14), ("پانزدهم", 15), ("شانزدهم", 16), ("هفدهم", 17), ("هجدهم هیجدهم", 18),
        ("نوزدهم", 19), ("بیستم", 20), ("سیام", 30));
    private static readonly Dictionary<string, int> Months = Words(("فروردین اردیبهشت خرداد تیر مرداد امرداد شهریور", 31),
        ("مهر آبان آذر دی بهمن اسفند", 30), ("ژانویه مارس ژوئیه جولای اوت آگوست اکتبر دسامبر", 31),
        ("آوریل ژوئن سپتامبر نوامبر", 30), ("فوریه", 29));
    // Also a bullet and a stamp. A small cardinal in front of these can be a count.
    private static readonly HashSet<string> NounMonths = ["تیر", "مهر"];
    private static readonly HashSet<string> Currency = ["تومان", "تومن", "ریال"];
    private static readonly HashSet<string> Counters = ["تا", "عدد", "نفر", "کیلو", "کیلوگرم", "گرم", "لیتر", "متر",
        "کیلومتر", "بسته", "جلد", "صفحه", "بار", "لیوان", "قرص", "درصد", Minute, Hour, "روز", "هفته", "ماه", "سال"];
    private static readonly HashSet<string> CalendarCounters = ["روز", "هفته", "ماه", "سال"];
    private static readonly HashSet<string> Alternatives = ["تا", "الی", "یا"];
    private static readonly HashSet<string> Vague = ["چند", "چندین", "ها", "های", "منفی", "ممیز", "اندی", "خرده", "نصف",
        "یکی"];
    private static readonly HashSet<string> Later = ["دیگه", "دیگر"];
    private static readonly HashSet<string> DayParts = ["صبح", "ظهر", "عصر", "غروب", "بعدازظهر", "بعد"];

    private const char Joiner = '\u200c';
    private const string Edge = ".,،؛;:!?؟«»()[]\"…";
    private static readonly Regex Chunks = new(@"\S+", RegexOptions.CultureInvariant);
    private static readonly Regex Parts = new("[^\u200c]+", RegexOptions.CultureInvariant);
    // The model often joins neighbouring number words, for example a scale and its unit.
    private static readonly Regex Joined = JoinedWords();

    private static Regex JoinedWords()
    {
        static string Any(params IEnumerable<string>[] names) =>
            string.Join('|', names.SelectMany(n => n).OrderByDescending(n => n.Length));
        var large = Any(Hundreds.Keys, Tens.Keys, Teens.Keys);
        var every = Any(Hundreds.Keys, Tens.Keys, Teens.Keys, Units.Keys);
        return new($@"\A({And})?(?:({large})|({every}|[0-9,]+)?({Any(Scales.Keys)})({Any(Currency)})?)({And})?\z", RegexOptions.CultureInvariant);
    }

    private sealed record Word(string Text, int Start, int End, bool Stop);
    private sealed record Edit(int Start, int End, string Text);

    private static int? Find(Dictionary<string, int> source, string? word) =>
        word != null && source.TryGetValue(word, out var value) ? value : null;
    private static bool In(HashSet<string> source, string? word) => word != null && source.Contains(word);

    private static string Clean(string value) => string.Concat(value
        .Where(c => c != Joiner && c is not (>= '\u064b' and <= '\u0652'))
        .Select(c => c switch
        {
            >= '۰' and <= '۹' => (char)('0' + c - '۰'),
            >= '٠' and <= '٩' => (char)('0' + c - '٠'),
            '٬' => ',', 'ي' => 'ی', 'ك' => 'ک', _ => c
        }));

    private static readonly Regex DigitNumber = new(@"\A(?:[0-9]{1,6}|[0-9]{1,3},[0-9]{3})\z", RegexOptions.CultureInvariant);
    // A whole number that is already written in digits. Longer numbers are complete amounts, never a part of one.
    private static int? Written(string? word) => word is { Length: < 8 } && DigitNumber.IsMatch(word)
        ? int.Parse(word.Replace(",", ""), NumberStyles.None, CultureInfo.InvariantCulture) : null;

    private static List<Word> Tokens(string text, bool typed)
    {
        var result = new List<Word>();
        foreach (Match match in Chunks.Matches(text))
        {
            var core = match.Value.Trim(Edge.ToCharArray());
            if (core.Length == 0) continue;
            var from = match.Index + match.Value.TakeWhile(c => Edge.Contains(c)).Count();
            var whole = Clean(core);
            (int Start, int Length)[] parts = Units.ContainsKey(whole) || Tens.ContainsKey(whole) ||
                Hundreds.ContainsKey(whole) || Ordinals.ContainsKey(whole) ? [(0, core.Length)]
                : [.. Parts.Matches(core).Select(p => (p.Index, p.Length))];
            foreach (var part in parts)
            {
                var word = core.Substring(part.Start, part.Length);
                var clean = Clean(word);
                (int Start, int Length)[] pieces = clean.Length == word.Length &&
                    (typed || !word.Any(char.IsDigit)) && Joined.Match(clean) is { Success: true } join
                    ? [.. join.Groups.Values.Skip(1).Where(g => g.Success).Select(g => (g.Index, g.Length))] : [(0, word.Length)];
                foreach (var piece in pieces)
                    result.Add(new(Clean(word.Substring(piece.Start, piece.Length)), from + part.Start + piece.Start,
                        from + part.Start + piece.Start + piece.Length, false));
            }
            // Punctuation after the last piece ends any phrase.
            if (from + core.Length < match.Index + match.Length) result[^1] = result[^1] with { Stop = true };
        }
        return result;
    }

    private static string Persian(long value, bool group = true)
    {
        var digits = value.ToString(CultureInfo.InvariantCulture);
        var result = new StringBuilder();
        for (var i = 0; i < digits.Length; i++)
        {
            if (group && i > 0 && (digits.Length - i) % 3 == 0) result.Append('٬');
            result.Append((char)('۰' + (digits[i] - '0')));
        }
        return result.ToString();
    }

    private sealed class Spoken(List<Word> words, bool typed)
    {
        public readonly bool[] Used = new bool[words.Count];

        public string? At(int i) => i >= 0 && i < words.Count ? words[i].Text : null;

        // Digits count as a part of a number only in typed text.
        public int? Digit(int i) => typed ? Written(At(i)) : null;

        private bool Cardinal(int i) => At(i) is { } word && (Units.ContainsKey(word) || Teens.ContainsKey(word) ||
            Tens.ContainsKey(word) || Hundreds.ContainsKey(word) || Scales.ContainsKey(word) || word == "صفر" ||
            word.Any(char.IsDigit));

        // Anything that could be a price on its own, unlike a small count such as two coffees.
        public bool Large(int i) => Cardinal(i) && Find(Units, At(i)) == null;

        // True if a new number starts here.
        public bool Number(int i) => i >= 0 && i < words.Count && !Used[i] &&
            (Cardinal(i) || Find(Ordinals, At(i)) != null || At(i) == Half);

        public bool Open(int i) => i >= 0 && i < words.Count && !words[i].Stop;

        // The end of one uninterrupted number phrase, whether or not it is a valid number.
        public int Run(int from)
        {
            var i = from;
            if (Find(Ordinals, At(i)) != null) return i + 1;
            while (true)
            {
                i++;
                if (!Open(i - 1)) return i;
                var next = At(i) == And && Open(i) ? i + 1 : i;
                if (!Number(next)) return i;
                if (Find(Ordinals, At(next)) != null)
                    return next == i + 1 && Find(Tens, At(i - 1)) != null ? next + 1 : i;
                i = next;
            }
        }

        // Whole numbers below one hundred that start here, with the index after each.
        public List<(int Value, int End)> Small(int i)
        {
            var result = new List<(int, int)>();
            if (Digit(i) is < 100 and { } digit) result.Add((digit, i + 1));
            if ((Find(Units, At(i)) ?? Find(Teens, At(i))) is { } single) result.Add((single, i + 1));
            if (Find(Tens, At(i)) is not { } ten) return result;
            result.Add((ten, i + 1));
            if (Open(i) && Open(i + 1) && At(i + 1) == And && Find(Units, At(i + 2)) is { } rest)
                result.Add((ten + rest, i + 3));
            return result;
        }

        // Reads the whole range as an amount. Null means that a part or the scale is missing or unclear.
        public long? Amount(int from, int to, bool money)
        {
            long total = 0;
            var scale = long.MaxValue;
            var thousands = false;
            var i = from;
            while (true)
            {
                if (total > 0 && At(i) == Half && i + 1 == to)
                    return scale >= 1_000_000 ? total + scale / 2 : null;
                long value = 0;
                var limit = 1000;
                if (i < to && Digit(i) is { } digit)
                {
                    value = digit;
                    i++;
                }
                else while (i < to)
                {
                    var split = At(i + 1) == "صد" && i + 1 < to && At(i) is "چهار" or "شش" or "هفت" or "هشت";
                    var found = split ? Units[At(i)!] * 100
                        : Find(Hundreds, At(i)) ?? Find(Tens, At(i)) ?? Find(Teens, At(i)) ?? Find(Units, At(i));
                    if (found is not { } part) break;
                    var size = part >= 100 ? 1000 : part >= 20 ? 100 : 20;
                    if (size > limit || part is >= 10 and <= 19 && limit < 100) return null;
                    value += part;
                    limit = part >= 100 ? 100 : part >= 20 ? 10 : 0;
                    i += split ? 2 : 1;
                    if (limit == 0 || At(i) != And || i + 1 >= to || At(i + 1) == Half) break;
                    var next = Find(Tens, At(i + 1)) ?? Find(Teens, At(i + 1)) ?? Find(Units, At(i + 1));
                    if (next == null || limit == 10 && next >= 10) break;
                    if (limit == 10) limit = 20;
                    i++;
                }
                var half = false;
                if (value > 0 && At(i) == And && i + 1 < to && At(i + 1) == Half)
                {
                    half = true;
                    i += 2;
                }
                else if (value == 0 && total == 0 && At(i) == Half)
                {
                    half = true;
                    i++;
                }
                if (value == 0 && !half || value >= scale) return null;
                if ((i < to ? Find(Scales, At(i)) : null) is not { } unit)
                {
                    if (i != to || half || scale == long.MaxValue && money) return null;
                    // Two million and five hundred usually means two and a half million. So does two thousand and five hundred.
                    if (total > 0 && value < 1000 && (!thousands || total + value < 10_000)) return null;
                    return total + value;
                }
                if (unit >= scale) return null;
                scale = unit;
                thousands |= unit == 1000;
                total += value * unit + (half ? unit / 2 : 0);
                i++;
                if (i == to) return total;
                if (At(i) != And) return null;
                i++;
            }
        }

        // True if a longer number, a range or a counted thing follows, so the phrase before this is not a time.
        public bool Continues(int i)
        {
            if (!Open(i - 1) || At(i) is not { } next) return false;
            if (Number(i) || Currency.Contains(next) || Scales.ContainsKey(next) || next is Half or Quarter) return true;
            if (Counters.Contains(next) && !CalendarCounters.Contains(next) && !Alternatives.Contains(next)) return true;
            if (next is "مانده" or "مونده") return true;
            return (next is And or "به" || Alternatives.Contains(next)) && (Number(i + 1) || At(i + 1) == Quarter);
        }

        // True if the counted hours or minutes before this end in "from now".
        public bool Ahead(int i)
        {
            while (Open(i - 1) && (At(i) is And or Half or Quarter or Minute || Number(i))) i++;
            return Open(i - 1) && In(Later, At(i));
        }
    }

    /// <summary>
    /// Returns the text with certain number phrases in digits. Text without one is returned unchanged. The parser reads
    /// every clause with <paramref name="typed"/>, because typed text can mix digits and words. Counts and dates then
    /// stay as the person wrote them and an amount does not need its currency. The guest clients also keep a small
    /// amount without a scale and ask about it. A connected draft leaves it empty.
    /// </summary>
    public static string Rewrite(string text, bool typed = false)
    {
        var words = Tokens(text, typed);
        var phrase = new Spoken(words, typed);
        var edits = new List<Edit>();
        void Replace(int from, int to, string value)
        {
            for (var at = from; at < to; at++) phrase.Used[at] = true;
            edits.Add(new(words[from].Start, words[to - 1].End, value));
        }

        for (var at = 0; at < words.Count; at++)
        {
            if (words[at].Text == Hour && !words[at].Stop && !phrase.Number(at - 1))
            {
                if (Clock(phrase, at + 1) is not var (minutes, end)) continue;
                if (end > at + 2 || phrase.Digit(at + 1) == null) Replace(at + 1, end, Show(minutes));
                else phrase.Used[at + 1] = true;
                continue;
            }
            if (!typed || phrase.Used[at] || phrase.Number(at - 1) || phrase.At(at - 1) is Hour or And) continue;
            // "Half past seven in the morning" and "a quarter to eight" need no word for hour in typed text.
            if (phrase.Number(at) && phrase.At(at + 1) == And && phrase.At(at + 2) is Half or Quarter &&
                In(DayParts, phrase.At(at + 3)) && phrase.Open(at + 2))
            {
                if (Clock(phrase, at) is var (time, stop)) Replace(at, stop, Show(time));
                continue;
            }
            if (words[at].Text != Quarter &&
                !(words[at].Text is "یک" or "یه" && phrase.Open(at) && phrase.At(at + 1) == Quarter)) continue;
            if (Clock(phrase, at) is var (early, last) && last > at + 2) Replace(at, last, Hour + " " + Show(early));
        }

        static string Show(int minutes) => Persian(minutes / 60, false) +
            (minutes % 60 == 0 ? "" : ":" + Persian(minutes % 60, false).PadLeft(2, '۰'));

        var amounts = new List<(int From, int To, string Value)>();
        var others = new List<(int From, int To, string Value)>();
        var unclear = false;
        var i = 0;
        while (i < words.Count)
        {
            if (!phrase.Number(i)) { i++; continue; }
            var from = i;
            var to = phrase.Run(i);
            i = to;
            var next = phrase.Open(to - 1) ? phrase.At(to) : null;
            var before = from > 0 && phrase.Open(from - 1) ? phrase.At(from - 1) : null;
            var single = to == from + 1 ? phrase.At(from) : null;
            // Digits with at most a scale are what the parser already reads.
            if (typed && phrase.At(from)!.Any(char.IsDigit) &&
                (single != null || to == from + 2 && Find(Scales, phrase.At(from + 1)) != null)) continue;
            var ranged = In(Alternatives, next) && phrase.Open(to) && phrase.Number(to + 1);
            var afterRange = (In(Alternatives, before) || before == And) && phrase.Number(from - 2);
            var certain = !In(Vague, before) && !ranged && !afterRange;
            var leadingNine = phrase.At(from) == NineOrNo;
            // After "and", this can be the end of a larger amount whose beginning was misheard.
            var priced = certain && before != And && !(leadingNine && phrase.At(from + 1) is not ("میلیون" or "میلیارد"));
            var free = typed && Find(Months, next) == null && !In(Counters, next);
            if (In(Currency, next) || free && priced && phrase.Amount(from, to, true) != null)
            {
                if (priced && phrase.Amount(from, to, true) is { } value) amounts.Add((from, to, Persian(value)));
                else unclear = true;
            }
            else if (Find(Months, next) is { } last)
            {
                int? value;
                if (Find(Ordinals, phrase.At(to - 1)) is not { } ordinal)
                {
                    value = phrase.Small(from).Where(n => n.End == to).Select(n => (int?)n.Value).FirstOrDefault();
                    if (single == NineOrNo || NounMonths.Contains(next!) && value <= 10) value = null;
                }
                else value = to == from + 1 ? ordinal
                    : to == from + 3 && ordinal < 10 ? Find(Tens, phrase.At(from)) + ordinal : null;
                if (certain && value <= last) others.Add((from, to, Persian(value.Value)));
            }
            // The word for thirtieth often arrives as two words.
            else if (single == "سی" && next == "ام" && phrase.Open(to) && Find(Months, phrase.At(to + 1)) is { } days)
            {
                if (certain && days >= 30) others.Add((from, to + 1, Persian(30)));
                i = to + 1;
            }
            else if (In(Counters, next) && !ranged)
            {
                var joined = next == Hour && phrase.Open(to) && phrase.Number(to + 1) || before == Hour;
                if (phrase.Amount(from, to, false) is not { } value || !certain || value <= 1 || leadingNine) continue;
                if (!typed)
                {
                    if (!joined) others.Add((from, to, Persian(value)));
                }
                else if (next is Hour or Minute && phrase.Ahead(to + 1)) Replace(from, to, Persian(value));
            }
            else if (Find(Ordinals, phrase.At(to - 1)) != null) { }
            // An unexplained number beside an amount can be a correction, a range or a second price.
            else if (ranged || Enumerable.Range(from, to - from).Any(phrase.Large)) unclear = true;
        }
        // The parsers accept one number in a purchase. Counts and dates beside money stay in words.
        if (!unclear) foreach (var (from, to, value) in amounts.Count > 0 || typed ? amounts : others) Replace(from, to, value);
        if (edits.Count == 0) return text;

        var result = new StringBuilder();
        var done = 0;
        foreach (var edit in edits.OrderBy(e => e.Start))
        {
            result.Append(text, done, edit.Start - done);
            // Joined words need a space next to the digits.
            if (edit.Start > done && char.IsLetter(text[edit.Start - 1])) result.Append(' ');
            result.Append(edit.Text);
            if (edit.End < text.Length && char.IsLetter(text[edit.End])) result.Append(' ');
            done = edit.End;
        }
        return result.Append(text, done, text.Length - done).ToString();
    }

    // Minutes after midnight and the index after the time. Null unless exactly one reading is possible.
    private static (int Minutes, int End)? Clock(Spoken phrase, int start)
    {
        var found = new HashSet<(int, int)>();
        void Add(int minutes, int end) { if (!phrase.Continues(end)) found.Add((minutes, end)); }
        void Before(int amount, int from)
        {
            var i = phrase.At(from) is "مانده" or "مونده" ? from + 1 : from;
            if (phrase.At(i) != "به") return;
            foreach (var (hour, end) in phrase.Small(i + 1))
                if (hour is >= 1 and <= 12) Add((hour == 1 ? 13 : hour) * 60 - amount, end);
        }
        if (phrase.At(start) == Quarter) Before(15, start + 1);
        if (phrase.At(start) is "یک" or "یه" && phrase.At(start + 1) == Quarter) Before(15, start + 2);
        foreach (var (value, end) in phrase.Small(start))
        {
            if (value is >= 1 and <= 59 && phrase.At(end) == Minute) Before(value, end + 1);
            if (value > 23) continue;
            var hour = value * 60;
            Add(hour, end);
            if (!phrase.Open(end - 1) || phrase.At(end) != And || !phrase.Open(end)) continue;
            if (phrase.At(end + 1) == Half) Add(hour + 30, end + 2);
            if (phrase.At(end + 1) == Quarter) Add(hour + 15, end + 2);
            foreach (var (minute, last) in phrase.Small(end + 1))
            {
                if (minute > 59) continue;
                if (phrase.Open(last - 1) && phrase.At(last) == Minute) Add(hour + minute, last + 1);
                else if (minute >= 10) Add(hour + minute, last);
            }
        }
        return found.Count == 1 ? found.Single() : null;
    }
}
