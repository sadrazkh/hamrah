using System.Text.Json;
using Hamrah.Assistant;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class TextParserTests
{
    private const string Zone = "Asia/Tehran";
    private static readonly DateTimeOffset Capture = new(2026, 12, 31, 21, 0, 0, TimeSpan.Zero);

    private static JsonElement Fixture(string relative)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !File.Exists(Path.Combine(dir.FullName, relative))) dir = dir.Parent;
        Assert.NotNull(dir);
        return JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(Path.Combine(dir.FullName, relative)));
    }

    [Fact]
    public void MixedGuestReferencesKeepUnscaledMoneySeparateFromReadyCalls()
    {
        var fixture = Fixture("tests/fixtures/guest.json");
        var expected = fixture.GetProperty("expected");
        foreach (var sample in fixture.GetProperty("cases").EnumerateArray())
        {
            var drafts = TextParser.Parse(sample.GetProperty("text").GetString()!,
                fixture.GetProperty("capturedAt").GetDateTimeOffset(), fixture.GetProperty("timeZone").GetString()!,
                sample.GetProperty("locale").GetString()!);
            Assert.Equal(2, drafts.Count);
            var expense = drafts[0];
            Assert.Equal("RecordExpense", expense.Intent);
            Assert.Equal("amount", Assert.Single(expense.Missing));
            Assert.Equal("IRR", Assert.Single(expense.Payload).Value);
            var call = drafts[1];
            Assert.Equal("CreateTask", call.Intent);
            Assert.Empty(call.Missing);
            Assert.Equal(sample.GetProperty("taskTitle").GetString(), call.Payload["title"]);
            Assert.Equal(expected.GetProperty("dueDate").GetString(), call.Payload["dueDate"]);
            Assert.Equal(expected.GetProperty("dueTime").GetString(), call.Payload["dueTime"]);
            Assert.Equal(Zone, call.Payload["timeZone"]);
        }
    }

    [Fact]
    public void ClockMatchesGuestCasesAndRetainsInvalidValuesForReview()
    {
        var data = Fixture("tests/fixtures/guest.json");
        foreach (var sample in data.GetProperty("taskCases").EnumerateArray())
        {
            var call = Assert.Single(TextParser.Parse(sample.GetProperty("text").GetString()!, Capture, Zone, "en"));
            var expectedTime = sample.GetProperty("dueTime").GetString();
            Assert.Equal(sample.GetProperty("title").GetString(), call.Payload["title"]);
            Assert.Equal(expectedTime, call.Payload.GetValueOrDefault("dueTime", ""));
            Assert.Equal("2027-01-02", call.Payload["dueDate"]);
            if (string.IsNullOrEmpty(expectedTime)) Assert.Equal("dueTime", Assert.Single(call.Missing));
            else Assert.Empty(call.Missing);
        }
    }

    [Fact]
    public void EverySharedMoneyBoundaryRequiresAUnitAndCheckedConversion()
    {
        var cases = Fixture("docs/39-confirmation-cases.json").GetProperty("localInput");
        foreach (var sample in cases.EnumerateArray())
        {
            var raw = sample.GetProperty("text").GetString();
            var unit = sample.GetProperty("unit").GetString();
            var suggestion = Assert.Single(TextParser.Parse($"Paid {raw} {unit}", Capture, Zone, "en"));
            if (sample.TryGetProperty("irr", out var expected))
            {
                Assert.Equal(expected.GetString(), suggestion.Payload["amount"]);
                Assert.Empty(suggestion.Missing);
            }
            else
            {
                Assert.False(suggestion.Payload.ContainsKey("amount"));
                Assert.Equal("amount", Assert.Single(suggestion.Missing));
            }
        }
    }

    [Theory]
    [InlineData("Paid 2,500,000 rials", "2500000")]
    [InlineData("۲۵۰ هزار تومان خرج کردم", "2500000")]
    [InlineData("٢٥٠ هزار ريال دادم", "250000")]
    [InlineData("Spent 2 million tomans.", "20000000")]
    [InlineData("I paid 250,000 tomans for lunch", "2500000")]
    public void ExactAmountsRemainWholeRials(string input, string expected)
    {
        var suggestion = Assert.Single(TextParser.Parse(input, Capture, Zone, "fa-IR"));
        Assert.Equal(expected, suggestion.Payload["amount"]);
        Assert.Empty(suggestion.Missing);
    }

    [Theory]
    [InlineData("برای ۲ قهوه ۳۰۰ تومان دادم")]
    [InlineData("Spent 12.5 tomans")]
    [InlineData("Paid − 10 rials")]
    [InlineData("منفی ۱۰ تومان دادم")]
    [InlineData("Paid minus 20 tomans")]
    [InlineData("Paid invoiceA20 rials")]
    [InlineData("250 thousand spent")]
    [InlineData("Paid 25 tomans or rials")]
    [InlineData("Spent 12/34 rials")]
    [InlineData("Paid 12,34,567 rials")]
    public void UnsafeMoneyNeedsReview(string input)
    {
        var draft = Assert.Single(TextParser.Parse(input, Capture, Zone, "fa-IR"));
        Assert.False(draft.Payload.ContainsKey("amount"));
        Assert.Equal("amount", Assert.Single(draft.Missing));
    }

    [Theory]
    [InlineData("Call Mina at 9-10")]
    [InlineData("Call Mina at 9 or 10 pm")]
    [InlineData("Call Mina at 9:30 pm or 11")]
    [InlineData("فردا ساعت ۹ و ۵ تماس بگیرم")]
    [InlineData("فردا ساعت ۹ تا ۱۰ تماس بگیرم")]
    [InlineData("فردا ساعت ۹:۰۰ صبح یا ۱۰ تماس بگیرم")]
    public void AmbiguousClockKeepsOriginalTimeInTheTitle(string input)
    {
        var call = Assert.Single(TextParser.Parse(input, Capture, Zone, "fa-IR"));
        Assert.Contains("9", call.Payload["title"]);
        Assert.False(call.Payload.ContainsKey("dueTime"));
        Assert.Equal("dueTime", Assert.Single(call.Missing));
    }

    [Theory]
    [InlineData("Call Mina at 9 p.m.", "21:00")]
    [InlineData("ساعت ۱۲ شب تماس بگیرم", "00:00")]
    [InlineData("فردا ساعت ۱۲ ظهر تماس بگیرم", "12:00")]
    [InlineData("فردا ساعت ۴:۳۰ بعد از ظهر تماس بگیرم", "16:30")]
    [InlineData("فردا ساعت ۴ بعدازظهر تماس بگیرم", "16:00")]
    public void DayPeriodsResolveToLocalClockTime(string input, string expected)
    {
        var call = Assert.Single(TextParser.Parse(input, Capture, Zone, "fa-IR"));
        Assert.Equal(expected, call.Payload["dueTime"]);
        Assert.Empty(call.Missing);
    }

    [Theory]
    [InlineData("Spent 10 tomans. Another phrase")]
    [InlineData("Call Sara; Call Ali")]
    [InlineData("Paid 10 rials; Paid 20 rials")]
    [InlineData("unrecognized")]
    public void UnsupportedOrIncompleteIntentSetsFallBackToReview(string input)
    {
        Assert.Empty(TextParser.Parse(input, Capture, Zone, "en"));
    }

    [Fact]
    public void PlannedPaymentsAreNeverExpenses()
    {
        foreach (var item in Fixture("tests/fixtures/payment-plans.json").EnumerateArray())
        {
            var drafts = TextParser.Parse(item.GetProperty("text").GetString()!, Capture, Zone, "fa-IR");
            if (item.TryGetProperty("review", out _))
            {
                Assert.Empty(drafts);
                continue;
            }
            var plan = Assert.Single(drafts);
            Assert.Equal("CreateTask", plan.Intent);
            Assert.Equal(item.GetProperty("title").GetString(), plan.Payload["title"]);
            Assert.Equal(item.GetProperty("day").GetString(), plan.Payload["dueDate"]);
            Assert.Equal(item.TryGetProperty("time", out var time) ? time.GetString() : null,
                plan.Payload.GetValueOrDefault("dueTime"));
        }
    }

    [Theory]
    [InlineData("persian-phrases")]
    [InlineData("persian-phrases-extended")]
    public void EverydayPhrasesHaveTheSharedMeaning(string name)
    {
        var data = Fixture($"tests/fixtures/{name}.json");
        var zone = data.GetProperty("zone").GetString()!;
        List<string> wrong = [];
        var count = 0;
        foreach (var item in data.GetProperty("cases").EnumerateArray())
        {
            count++;
            var now = (item.TryGetProperty("now", out var own) ? own : data.GetProperty("now")).GetDateTimeOffset();
            var at = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(zone));
            var today = DateOnly.FromDateTime(at.DateTime);
            var actual = TextParser.Parse(item.GetProperty("message").GetString()!, at, zone, "fa-IR").Select(d =>
                d.Intent == "RecordExpense"
                    ? $"expense {d.BusinessDay ?? today:yyyy-MM-dd} {d.Payload.GetValueOrDefault("amount")}"
                    : $"task {d.Payload["dueDate"]} {d.Payload.GetValueOrDefault("dueTime")} {d.Payload["title"]} {string.Join(',', d.Missing)}");
            var records = item.GetProperty("items").EnumerateArray().ToArray();
            // Income has no draft type here. It must not become an expense, and nothing beside it or beside another unread
            // clause may be proposed alone, because the connected review does not show the message.
            var expected = item.TryGetProperty("unread", out _) || records.Any(r => r.GetProperty("kind").GetString() == "income") ? [] : records.Select(r =>
                r.GetProperty("kind").GetString() == "task"
                    ? $"task {r.GetProperty("date")} {r.GetProperty("time")} {r.GetProperty("title")} {(r.TryGetProperty("unreadTime", out _) ? "dueTime" : "")}"
                    : $"expense {r.GetProperty("date")} {(r.TryGetProperty("connectedIrr", out var exact) ? exact : r.GetProperty("amountIrr")).GetString()}");
            var (wanted, result) = (string.Join(" | ", expected), string.Join(" | ", actual));
            if (result != wanted) wrong.Add($"{item.GetProperty("id")}: expected '{wanted}' but got '{result}'");
        }
        Assert.True(count >= 30);
        Assert.True(wrong.Count == 0, string.Join('\n', wrong));
    }

    [Fact]
    public void JoinedCommandsPreserveTheSecondIntentWithoutTruncatingItsClock()
    {
        var drafts = TextParser.Parse("Paid 20 rials and call Sara tomorrow at 9.30", Capture, Zone, "en");
        Assert.Equal("20", drafts[0].Payload["amount"]);
        Assert.Equal("call Sara at 9.30", drafts[1].Payload["title"]);
        Assert.Equal("dueTime", Assert.Single(drafts[1].Missing));
        Assert.False(drafts[1].Payload.ContainsKey("dueTime"));
    }

    [Fact]
    public void RelativeDateUsesCaptureInstantInTheSuppliedZone()
    {
        var call = Assert.Single(TextParser.Parse("Call Sara tomorrow", Capture, "UTC", "en"));
        Assert.Equal("2027-01-01", call.Payload["dueDate"]);
        Assert.False(call.Payload.ContainsKey("dueTime"));
        Assert.Empty(call.Missing);
        Assert.Empty(TextParser.Parse("Call Sara tomorrow", Capture, "Unknown/Zone", "en"));
    }
}
