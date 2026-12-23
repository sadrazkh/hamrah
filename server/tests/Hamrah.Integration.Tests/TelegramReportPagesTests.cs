using Hamrah.Workflows;
using Xunit;
using static Hamrah.Workflows.TelegramReportPages;

namespace Hamrah.Integration.Tests;

public sealed class TelegramReportPagesTests
{
    private static readonly DateOnly Day = new(2026, 3, 21);

    [Theory]
    [InlineData(true, "Task", "Payment", "toman", "Expenses")]
    [InlineData(false, "کار", "پرداخت", "تومان", "هزینه‌ها")]
    public void PreservesAuthorizedOrderAndShowsTotalOnce(bool en, string task, string due, string unit, string total)
    {
        var tasks = Enumerable.Range(1, 9).Select(i =>
            new TaskRow($"{task} {i}", i == 9 ? null : new TimeOnly(8 + i, 0))).ToArray();
        var dues = Enumerable.Range(1, 7).Select(i => new DueRow($"{due} {i}", 101)).ToArray();
        var first = Render(Day, en, tasks, dues, 137501, 0);
        var last = Render(Day, en, tasks, dues, 137501, 1);
        Assert.Contains($"{total} 13,750.1 {unit}", first);
        Assert.DoesNotContain(total, last);
        Assert.Equal(14, first.Count(c => c == '•'));
        Assert.Contains($"• 09:00 {task} 1", first);
        Assert.Contains($"• 16:00 {task} 8", first);
        Assert.Contains($"• {due} 6 · 10.1 {unit}", first);
        Assert.Equal($"• {task} 9\n• {due} 7 · 10.1 {unit}", last);
    }

    [Theory]
    [InlineData(true, "Nothing is scheduled today.")]
    [InlineData(false, "برای امروز کاری برنامه‌ریزی نشده است.")]
    public void EmptyDayHasOnlyOnePage(bool en, string message)
    {
        Assert.EndsWith(message, Render(Day, en, [], [], 0, 0));
        foreach (var index in new[] { -1, 1, int.MaxValue })
            Assert.Throws<ArgumentOutOfRangeException>(() => Render(Day, en, [], [], 0, index));
    }

    [Fact]
    public void EqualTimesRetainInputOrderAndTitlesCannotInsertLines()
    {
        var time = new TimeOnly(8, 0);
        var title = string.Concat(Enumerable.Repeat("🍊", 101));
        var text = Render(Day, true, [new("Z\u202e\u2066\n\u200fA", time), new(title, time)], [], 0, 0);
        Assert.Equal("• 08:00 Z    A", text.Split('\n')[4]);
        Assert.EndsWith("• 08:00 " + string.Concat(Enumerable.Repeat("🍊", 100)), text);
    }

    [Fact]
    public void DuesCanContinueWithoutTasks()
    {
        var dues = Enumerable.Repeat(new DueRow("Rent", 1), 13).ToArray();
        Assert.Equal("• Rent · 0.1 toman", Render(Day, true, [], dues, 0, 2));
        Assert.Throws<ArgumentOutOfRangeException>(() => Render(Day, true, [], dues, 0, 3));
    }
}
