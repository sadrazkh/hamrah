using System.Globalization;

namespace Hamrah.Finance;

/// <summary>Monthly due dates in the plan's repeat calendar. An absent calendar is the released Gregorian rule.</summary>
internal static class DueMonths
{
    /// <summary>Counts from the anchor every time, so a clamped day never becomes the next anchor. Exact is false
    /// when the month lacks the anchor day and Day is its last day.</summary>
    internal static (DateOnly Day, bool Exact) At(DateOnly anchor, int months, bool persian)
    {
        if (!persian)
        {
            var next = anchor.AddMonths(months);
            return (next, next.Day == anchor.Day);
        }
        var calendar = new PersianCalendar();
        var start = anchor.ToDateTime(TimeOnly.MinValue);
        var index = calendar.GetYear(start) * 12 + calendar.GetMonth(start) - 1 + months;
        var (year, month, wanted) = (index / 12, index % 12 + 1, calendar.GetDayOfMonth(start));
        var last = calendar.GetDaysInMonth(year, month);
        return (DateOnly.FromDateTime(calendar.ToDateTime(year, month, Math.Min(wanted, last), 0, 0, 0, 0)), wanted <= last);
    }
}
