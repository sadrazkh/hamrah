using System.Globalization;
using System.Text.Json;

namespace Hamrah.Planning;

internal sealed class PlanInput(string code = "command.invalid") : Exception(code);

internal sealed class Fields(JsonElement payload)
{
    public void Only(params string[] names)
    {
        if (payload.EnumerateObject().Any(x => !names.Contains(x.Name))) throw new PlanInput();
    }

    public bool Has(string field) => payload.TryGetProperty(field, out _);

    public string Text(string field, int length = 80)
    {
        if (!payload.TryGetProperty(field, out var v) || v.ValueKind != JsonValueKind.String ||
            v.GetString() is not { } s || string.IsNullOrWhiteSpace(s) || s.Length > length || s.Contains('\0'))
            throw new PlanInput();
        return s;
    }

    public int Number(string field, int min, int max, int fallback)
    {
        if (!payload.TryGetProperty(field, out var v)) return fallback;
        if (v.ValueKind != JsonValueKind.Number || !v.TryGetInt32(out var n) || n < min || n > max)
            throw new PlanInput();
        return n;
    }

    public bool Flag(string field)
    {
        if (!payload.TryGetProperty(field, out var value) ||
            value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw new PlanInput();
        return value.GetBoolean();
    }

    public Guid Id(string field) => Guid.TryParseExact(Text(field), "D", out var id)
        && id.Version is 4 or 7 ? id : throw new PlanInput();

    public long Counter(string field) => long.TryParse(Text(field), NumberStyles.None,
        CultureInfo.InvariantCulture, out var n) && n.ToString(CultureInfo.InvariantCulture) == Text(field)
        ? n : throw new PlanInput();

    public Fields[] Rows(string field)
    {
        if (!payload.TryGetProperty(field, out var a) || a.ValueKind != JsonValueKind.Array ||
            a.GetArrayLength() is < 1 or > 100) throw new PlanInput();
        return a.EnumerateArray().Select(v =>
            v.ValueKind == JsonValueKind.Object ? new Fields(v) : throw new PlanInput()).ToArray();
    }

    public DateOnly Date(string field) =>
        DateOnly.TryParseExact(Text(field), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None,
            out var day) && day.Year is >= 1900 and <= 2200 ? day : throw new PlanInput();

    public TimeOnly? Time(string field)
    {
        if (!Has(field)) return null;
        return TimeOnly.TryParseExact(Text(field), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None,
            out var time) ? time : throw new PlanInput();
    }

    public DateTimeOffset Instant(string name)
    {
        var raw = Text(name);
        if (raw.Length < 20 || raw[10] != 'T' || !(raw.EndsWith('Z') || raw[^6] is '+' or '-') ||
            !payload.GetProperty(name).TryGetDateTimeOffset(out var value) || value.Year is < 1900 or > 2200)
            throw new PlanInput();
        var utc = value.ToUniversalTime();
        return utc.AddTicks(-(utc.Ticks % 10));
    }

    public string? Zone() => Has("timeZone") ? CivilSchedule.Zone(Text("timeZone")).Id : null;
}

internal static class CivilSchedule
{
    internal static TimeZoneInfo Zone(string id)
    {
        if (!TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone) || !zone.HasIanaId)
            throw new PlanInput("time.zone_invalid");
        return zone;
    }

    internal static DateTimeOffset Instant(DateOnly day, TimeOnly time, string? zone)
    {
        var tz = Zone(zone ?? throw new PlanInput());
        var local = day.ToDateTime(time, DateTimeKind.Unspecified);
        if (tz.IsInvalidTime(local)) throw new PlanInput("time.nonexistent");
        if (tz.IsAmbiguousTime(local)) throw new PlanInput("time.ambiguous");
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, tz));
    }

    private static Calendar CalendarFor(string calendar) => calendar switch
    {
        "persian" => new PersianCalendar(),
        "gregorian" => new GregorianCalendar(),
        _ => throw new PlanInput()
    };

    internal static Recurrence Rule(Guid workspace, Fields fields, DateOnly anchor, DateTimeOffset now)
    {
        var frequency = fields.Text("frequency");
        var calendar = fields.Has("calendar") ? fields.Text("calendar") : "persian";
        var policy = fields.Has("monthPolicy") ? fields.Text("monthPolicy") : "clamp";
        var end = fields.Date("endsOn");
        if (frequency is not ("daily" or "weekly" or "monthly" or "yearly") ||
            policy is not ("clamp" or "skip") || end < anchor) throw new PlanInput();
        var day = CalendarFor(calendar).GetDayOfMonth(anchor.ToDateTime(TimeOnly.MinValue));
        return new(workspace, Guid.CreateVersion7(), calendar, frequency,
            fields.Number("interval", 1, 365, 1), anchor, day, policy, now) { EndsOn = end };
    }

    // Always compute from the original calendar month. A February clamp must never become March's anchor.
    internal static IEnumerable<DateOnly> Dates(Recurrence rule, DateOnly after, DateOnly through)
    {
        var calendar = CalendarFor(rule.Calendar);
        var anchor = rule.AnchorDate.ToDateTime(TimeOnly.MinValue);
        var index = (calendar.GetYear(anchor) - 1) * 12 + calendar.GetMonth(anchor) - 1;
        var count = 0;
        for (var n = 0; ; n += rule.IntervalN)
        {
            DateOnly day;
            if (rule.Frequency is "daily" or "weekly")
            {
                var days = n * (rule.Frequency == "daily" ? 1 : 7);
                if (days > through.DayNumber - rule.AnchorDate.DayNumber) yield break;
                day = rule.AnchorDate.AddDays(days);
            }
            else
            {
                var target = index + n * (rule.Frequency == "yearly" ? 12 : 1);
                var year = target / 12 + 1;
                var month = target % 12 + 1;
                var last = calendar.GetDaysInMonth(year, month);
                day = DateOnly.FromDateTime(calendar.ToDateTime(year, month, Math.Min(rule.AnchorDay, last), 0, 0, 0, 0));
                if (day > through) yield break;
                if (last < rule.AnchorDay && rule.MonthPolicy == "skip") continue;
            }
            if (day <= after) continue;
            if (++count > 366) throw new PlanInput("series.range_too_large");
            yield return day;
        }
    }
}
