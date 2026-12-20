using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.Extensions.Configuration;

namespace Hamrah.Assistant;

public sealed record SuggestText(string Text, string Locale, string Provider, bool AllowExternalProcessing);

public sealed class TextModel(HttpClient client, IConfiguration config)
{
    private readonly string? key = config["TextModel:Key"];
    private readonly string? model = config["TextModel:Model"];
    private readonly Uri? endpoint = config.GetValue<bool>("TextModel:Enabled") &&
        Uri.TryCreate(config["TextModel:Endpoint"], UriKind.Absolute, out var url) &&
        url.Scheme == "https" && url.UserInfo == "" && url.Query == "" && url.Fragment == "" ? url : null;

    public string Provider => string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(model)
        ? "" : endpoint?.Authority ?? "";

    public async Task<string> Suggest(SuggestText input, CancellationToken ct)
    {
        if (!input.AllowExternalProcessing) throw ApiFault.Forbidden;
        if (Provider == "" || input.Provider != Provider) throw new ApiFault(409, "model.unavailable");
        if (input.Locale is not ("fa-IR" or "en") || string.IsNullOrWhiteSpace(input.Text) ||
            input.Text.Length > 220 || input.Text.Any(char.IsControl)) throw ApiFault.Invalid;

        // Only a label can cross back. Neither generated numbers nor generated titles enter a proposal.
        var text = input.Text.Trim();
        const string instruction = "Classify one Persian or English message. Return TASK for an actionable plan, EXPENSE for a completed purchase, UNKNOWN for everything else including mixed or conflicting intentions. Output only the uppercase label.";
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = JsonContent.Create(new { model, max_tokens = 8, messages = new[] {
                new { role = "system", content = instruction }, new { role = "user", content = text }
            } })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        string? label;
        try
        {
            using var response = await client.SendAsync(request, ct);
            response.EnsureSuccessStatusCode();
            using var data = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            var choices = data.RootElement.GetProperty("choices");
            label = choices.GetArrayLength() == 1
                ? choices[0].GetProperty("message").GetProperty("content").GetString()?.Trim() : null;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested &&
            ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException or OperationCanceledException)
        {
            throw new ApiFault(503, "model.unavailable");
        }
        var fa = input.Locale == "fa-IR";
        var prefix = label switch {
            "TASK" => fa ? "یادآوری " : "Task ",
            "EXPENSE" => fa ? "خرج " : "Spent ",
            _ => throw new ApiFault(422, "draft.rephrase")
        };
        var candidate = prefix + text;
        var parsed = TextParser.Parse(candidate, DateTimeOffset.UtcNow, "Asia/Tehran", input.Locale);
        if (parsed.Count != 1 || parsed[0].Intent != (label == "TASK" ? "CreateTask" : "RecordExpense"))
            throw new ApiFault(422, "draft.rephrase");
        return candidate;
    }
}
