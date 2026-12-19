using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class RegisteredReads
{
    // Projections are built from the same sealed documents and postings used by replication.
    // Changes and balances include both halves of a correction. The list shows only effective entries.
    private sealed class Ledger
    {
        private readonly Dictionary<Guid, Change> accounts;
        private readonly Dictionary<Guid, JsonElement> policies;
        private readonly Dictionary<Guid, decimal> balances = [];
        private readonly Dictionary<Guid, decimal> movement = [];
        private readonly Dictionary<Guid, string> principal = [];
        private readonly HashSet<Guid> reversed = [];
        private readonly Dictionary<Guid, JsonElement> inRange = [];
        public string NetExpense { get; }

        public Ledger(Change[] rows, DateOnly from, DateOnly until)
        {
            accounts = rows.Where(r => r.Kind == "ledger_account").ToDictionary(r => r.Id);
            policies = rows.Where(r => r.Kind == "balance_policy").Select(Value)
                .ToDictionary(p => p.GetProperty("accountId").GetGuid());
            foreach (var header in rows.Where(r => r.Kind == "entry"))
            {
                var value = Value(header);
                if (value.TryGetProperty("reversesId", out var original)) reversed.Add(original.GetGuid());
                var date = DateOnly.ParseExact(value.GetProperty("businessDate").GetString()!, "yyyy-MM-dd", Culture);
                if (date >= from && date < until && Field(value, "kind") != "opening") inRange.Add(header.Id, value);
            }
            decimal spending = 0;
            foreach (var line in rows.Where(r => r.Kind == "posting").Select(Value))
            {
                var accountId = line.GetProperty("accountId").GetGuid();
                var entryId = line.GetProperty("entryId").GetGuid();
                var accountClass = Field(Value(accounts[accountId]), "accountClass");
                var amount = line.GetProperty("amount").GetString()!;
                var signed = decimal.Parse(amount, NumberStyles.None, Culture);
                if (Field(line, "side") == "credit") signed = -signed;
                if (accountClass is "income" or "liability" or "equity") signed = -signed;
                balances[accountId] = balances.GetValueOrDefault(accountId) + signed;
                if (!inRange.ContainsKey(entryId)) continue;
                movement[accountId] = movement.GetValueOrDefault(accountId) + signed;
                if (accountClass == "expense") spending += signed;
                if (line.GetProperty("lineNo").GetInt32() == 1) principal.Add(entryId, amount);
            }
            NetExpense = spending.ToString(Culture);
        }

        public object View(object snapshot, Paging page)
        {
            var wallets = accounts.Values.Where(r => Field(Value(r), "kind") is "cash" or "bank" or "receivable" or "payable")
                .OrderBy(r => r.Id).Select(row =>
                {
                    var value = Value(row);
                    var known = Field(value, "kind") is "receivable" or "payable" ||
                        (policies.TryGetValue(row.Id, out var policy) && Field(policy, "openingState") is "posted" or "zero");
                    return new
                    {
                        row.Id, name = Field(value, "name"), balanceKnown = known,
                        balance = known ? balances.GetValueOrDefault(row.Id).ToString(Culture) : null,
                        netChange = movement.GetValueOrDefault(row.Id).ToString(Culture), row.Version
                    };
                }).ToArray();
            var entries = inRange.Where(e => !reversed.Contains(e.Key) && Field(e.Value, "kind") != "reversal")
                .Select(e => new
                {
                    entityId = e.Value.GetProperty("rootEntryId").GetGuid(),
                    effectiveEntryId = e.Key, version = Field(e.Value, "chainVersion"), kind = Field(e.Value, "kind"),
                    businessDate = Field(e.Value, "businessDate"), amount = principal[e.Key],
                    occurredAt = e.Value.GetProperty("occurredAt").GetDateTimeOffset(),
                    description = Field(e.Value, "description")
                })
                .OrderByDescending(e => e.businessDate, StringComparer.Ordinal)
                .ThenByDescending(e => e.occurredAt).ThenBy(e => e.entityId);
            return new { snapshot, NetExpense, accounts = wallets, entries = page.Page(entries, x => x.entityId) };
        }
    }
}
