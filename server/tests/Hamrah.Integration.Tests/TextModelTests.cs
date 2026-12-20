using System.Net;
using System.Net.Http.Json;
using Hamrah.Assistant;
using Hamrah.Contracts;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class TextModelTests
{
    private sealed class Stub(string label) : HttpMessageHandler
    {
        public int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls++;
            Assert.Equal("https://example.invalid/chat/completions", request.RequestUri?.AbsoluteUri);
            Assert.Equal("Bearer example", request.Headers.Authorization?.ToString());
            var json = await request.Content!.ReadAsStringAsync(ct);
            Assert.DoesNotContain("workspace", json);
            return new HttpResponseMessage(HttpStatusCode.OK) {
                Content = JsonContent.Create(new { choices = new[] { new { message = new { content = label } } } })
            };
        }
    }

    private static TextModel Create(HttpClient client, bool enabled = true) => new(client,
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["TextModel:Enabled"] = enabled.ToString(), ["TextModel:Key"] = "example",
            ["TextModel:Model"] = "test", ["TextModel:Endpoint"] = "https://example.invalid/chat/completions"
        }).Build());

    private static readonly SuggestText Input = new("جلسه تیم", "fa-IR", "example.invalid", true);

    [Fact]
    public async Task DisabledOrUnapprovedNeverCallsModel()
    {
        var stub = new Stub("TASK");
        using var client = new HttpClient(stub);
        await Assert.ThrowsAsync<ApiFault>(() => Create(client,false).Suggest(Input,default));
        await Assert.ThrowsAsync<ApiFault>(() => Create(client).Suggest(Input with { AllowExternalProcessing = false },default));
        await Assert.ThrowsAsync<ApiFault>(() => Create(client).Suggest(Input with { Provider = "different" },default));
        Assert.Equal(0, stub.Calls);
    }

    [Theory]
    [InlineData("TASK", "جلسه تیم", "یادآوری جلسه تیم")]
    [InlineData("EXPENSE", "تاکسی ۲۰۰", "خرج تاکسی ۲۰۰")]
    [InlineData("EXPENSE", "فردا پرداخت کنم", null)]
    [InlineData("TASK", "جلسه تیم؛ تماس با سارا", null)]
    [InlineData("TASK 5000", "جلسه تیم", null)]
    [InlineData("UNKNOWN", "جلسه تیم", null)]
    public async Task OnlySingleValidatedLabels(string label, string text, string? expected)
    {
        using var client = new HttpClient(new Stub(label));
        var input = Input with { Text = text };
        if (expected is null)
            await Assert.ThrowsAsync<ApiFault>(() => Create(client).Suggest(input,default));
        else Assert.Equal(expected, await Create(client).Suggest(input,default));
    }

    [Theory]
    [InlineData("جلسه تیم و تاکسی ۲۰۰", "جلسه تیم", "تاکسی ۲۰۰", "یادآوری جلسه تیم\nخرج تاکسی ۲۰۰")]
    [InlineData("Team meeting and taxi 300 rials", "Team meeting", "taxi 300 rials", "Task Team meeting\nSpent taxi 300 rials")]
    public async Task MixedClausesPreserveTheirWordsAndAmounts(string text, string task, string expense, string expected)
    {
        var label = System.Text.Json.JsonSerializer.Serialize(new[] {
            new { kind = "TASK", source = task }, new { kind = "EXPENSE", source = expense }
        });
        using var client = new HttpClient(new Stub(label));
        var input = Input with { Text = text, Locale = text.StartsWith('T') ? "en" : "fa-IR" };
        var result = await Create(client).Suggest(input, default);
        Assert.Equal(expected, result);
        var parsed = TextParser.Parse(result, DateTimeOffset.UtcNow, "Asia/Tehran", input.Locale);
        if (input.Locale == "fa-IR") Assert.Contains("amount", parsed[1].Missing);
        else Assert.Equal("300", parsed[1].Payload["amount"]);
    }

    [Theory]
    [InlineData("""[{"kind":"TASK","source":"Meeting"},{"kind":"EXPENSE","source":"taxi 500"}]""")]
    [InlineData("""[{"kind":"TASK","source":"Meeting"}]""")]
    [InlineData("""[{"kind":"TASK","source":"Meeting"},{"kind":"TASK","source":"taxi 50"}]""")]
    [InlineData("""[{"kind":"EXPENSE","source":"taxi 50"},{"kind":"TASK","source":"Meeting"}]""")]
    [InlineData("""[{"kind":"TASK","source":"Meeting and taxi 50","id":"extra"}]""")]
    [InlineData("""[{"kind":"EXPENSE","source":"Meeting and taxi 50","kind":"TASK"}]""")]
    [InlineData("[")]
    public async Task RejectUntrustedStructures(string label)
    {
        using var client = new HttpClient(new Stub(label));
        await Assert.ThrowsAsync<ApiFault>(() => Create(client).Suggest(Input with {
            Text = "Meeting and taxi 50", Locale = "en"
        }, default));
    }
}
