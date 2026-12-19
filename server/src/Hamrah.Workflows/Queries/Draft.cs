using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class RegisteredReads
{
    private sealed record Choice(string Value, string Label);

    private async Task<object?> Draft(Guid workspace, Guid id, object snapshot, CancellationToken ct)
    {
        var rows = await assistant.Snapshot(workspace, ct);
        var capture = rows.SingleOrDefault(r => r.Kind == "capture" && r.Id == id);
        if (capture == null) return null;
        var conversation = Value(capture).GetProperty("conversationId").GetGuid();
        var locale = Field(Value(rows.Single(r => r.Kind == "conversation" && r.Id == conversation)), "locale");
        var items = rows.Where(r => r.Kind == "draft_item" &&
                Value(r).GetProperty("captureId").GetGuid() == id)
            .OrderBy(r => Value(r).GetProperty("position").GetInt32()).ToArray();

        Dictionary<Guid, string> wallets = [];
        Dictionary<Guid, string> categories = [];
        if (items.Any(r => Field(Value(r), "intent") == "RecordExpense"))
        {
            var choices = await finance.Choices(workspace, ct);
            var ledger = await finance.Snapshot(workspace, ct);
            var accountsById = ledger.Where(r => r.Kind == "ledger_account").ToDictionary(r => r.Id);
            wallets = choices.Accounts.ToDictionary(k => k, k => Field(Value(accountsById[k]), "name")!);
            categories = ledger.Where(r => r.Kind == "category" && choices.Categories.ContainsKey(r.Id))
                .ToDictionary(r => r.Id, r => Field(Value(r), "title")!);
        }
        static Choice[] Options(Dictionary<Guid, string> source) => source.OrderBy(x => x.Key)
            .Select(k => new Choice(k.Key.ToString(), k.Value)).ToArray();
        object Clarification(JsonElement missing)
        {
            var field = missing.GetString()!;
            var code = field switch
            {
                "amount" => "amount.ambiguous",
                "dueTime" => "time.ambiguous",
                _ => $"{field}.required"
            };
            var allowFreeText = field is not ("accountId" or "categoryId");
            Choice[] choices = field switch
            {
                "accountId" => Options(wallets),
                "categoryId" => Options(categories),
                _ => []
            };
            return new { field, code, allowFreeText, choices };
        }

        string Preview(JsonElement row)
        {
            var payload = row.GetProperty("payload");
            if (Field(row, "intent") == "CreateTask")
                return Join(Field(payload, "title"), Field(payload, "dueDate"), Field(payload, "dueTime"),
                    Field(payload, "timeZone"));

            string? Label(string key, Dictionary<Guid, string> source) =>
                payload.TryGetProperty(key, out var value) ? source.GetValueOrDefault(value.GetGuid()) : null;
            var persian = locale == "fa-IR";
            var amount = Field(payload, "amount") is { } rial
                ? persian ? $"{rial} ریال" : $"{rial} IRR" : null;
            return Join(persian ? "هزینه" : "Expense", amount, Label("accountId", wallets),
                Label("categoryId", categories), Field(payload, "occurredAt"), Field(payload, "timeZone"));
        }

        return new
        {
            snapshot, id, capture.Version,
            items = items.Select(item =>
            {
                var value = Value(item);
                return new
                {
                    item.Id, item.Version, state = Field(value, "state"), intent = Field(value, "intent"),
                    preview = Preview(value),
                    missing = value.GetProperty("missing").EnumerateArray().Select(Clarification).ToArray()
                };
            }).ToArray()
        };
    }

    private static string Join(params string?[] fields) =>
        string.Join(" · ", fields.Where(s => !string.IsNullOrEmpty(s)));
}
