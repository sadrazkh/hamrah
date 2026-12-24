using System.Text.Json;
using Hamrah.Assistant;
using Xunit;

namespace Hamrah.Integration.Tests;

// Replays the fixture shared with the Android SpokenNumbers.kt.
public sealed class SpokenNumbersTests
{
    private sealed record Case(string Id, string Spoken, string Written);

    private static readonly Case[] cases = Load("cases");

    private static Case[] Load(string name) => JsonDocument.Parse(File.ReadAllText(
            Path.Combine(AppContext.BaseDirectory, "spoken-numbers.json"))).RootElement.GetProperty(name).EnumerateArray()
        .Select(row => new Case(row.GetProperty("id").GetString()!, row.GetProperty("spoken").GetString()!,
            row.GetProperty("written").GetString()!)).ToArray();

    [Fact]
    public void RewritesOnlyCertainPhrases()
    {
        Assert.True(cases.Length > 80);
        Assert.Empty(cases.Where(c => SpokenNumbers.Rewrite(c.Spoken) != c.Written)
            .Select(c => $"{c.Id}: {SpokenNumbers.Rewrite(c.Spoken)}"));
        // A second pass finds nothing more.
        Assert.Empty(cases.Where(c => SpokenNumbers.Rewrite(c.Written) != c.Written).Select(c => c.Id));
    }

    [Fact]
    public void TypedTextCanMixDigitsAndWords()
    {
        // Only the guest review can ask about a small amount without a scale.
        var typed = Load("typed").Where(c => c.Id != "typed-small").ToArray();
        Assert.True(typed.Length > 20);
        Assert.Empty(typed.Where(c => SpokenNumbers.Rewrite(c.Spoken, typed: true) != c.Written)
            .Select(c => $"{c.Id}: {SpokenNumbers.Rewrite(c.Spoken, typed: true)}"));
        Assert.Equal("هشتاد تومن", SpokenNumbers.Rewrite("هشتاد تومن", typed: true));
    }

    [Fact]
    public void EveryWholeThousandKeepsItsValueInTheParser()
    {
        string[] small = ["", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده", "سیزده",
            "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده"];
        string[] tens = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"];
        string[] hundreds = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"];
        for (var n = 1; n <= 999; n++)
        {
            var rest = n % 100;
            var spoken = string.Join(" و ", new[] { hundreds[n / 100], rest < 20 ? small[rest] : tens[rest / 10],
                rest < 20 ? "" : small[rest % 10] }.Where(part => part != ""));
            var written = SpokenNumbers.Rewrite(spoken + " هزار تومان نان خریدم");
            // Nine thousand can also be heard as no, one thousand.
            if (n == 9) Assert.Equal(spoken + " هزار تومان نان خریدم", written);
            else Assert.Equal((n * 10_000L).ToString(), Amount(written));
        }
        // An unclear amount must reach the user as missing, not as a smaller number.
        foreach (var text in new[] { "پنج تومن نان خریدم", "دویست هزار تا سیصد هزار تومان خرید", "دو میلیون و پانصد تومان دادم" })
            Assert.Null(Amount(SpokenNumbers.Rewrite(text)));
    }

    private static string? Amount(string text) => Assert.Single(TextParser.Parse(text,
        DateTimeOffset.Parse("2026-12-24T08:00:00+03:30"), "Asia/Tehran", "fa-IR")).Payload.GetValueOrDefault("amount");
}
