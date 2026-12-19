using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class GuestTransfer
{
    private async Task Upload(Scope scope, GuestSession session, Review review, GuestChunk part, CancellationToken ct)
    {
        if (review.Approval == null || part.ReviewDigest != review.Plan.ReviewDigest ||
            !Counter(part.Part, out var index) || index > review.Parts.Count ||
            part.Items is not { Length: >= 1 and <= 25 } ||
            part.Items.Any(i => i?.Command == null || i.Command.Payload.ValueKind != JsonValueKind.Object))
            throw Changed;
        if (part.Items.Any(i => i.Command.Payload.EnumerateObject().Any(p =>
                p.Value.ValueKind != JsonValueKind.String &&
                !(p.Name == "reminderMinutes" && p.Value.ValueKind == JsonValueKind.Number)) ||
            System.Text.Encoding.UTF8.GetByteCount(i.Command.Payload.GetRawText()) > 8192))
            throw ApiFault.Invalid;
        var digest = GuestDigests.Hash(part);
        if (index < review.Parts.Count)
        {
            if (review.Parts[(int)index] != digest) throw Changed;
            return;
        }
        if (session.State is not ("approved" or "staged")) throw Changed;
        var pending = session.Staging == null ? [] : JsonSerializer.Deserialize<List<GuestUpload>>(session.Staging)!;
        var selected = review.Approval.Decisions.Where(d => d.Action == "create").ToDictionary(d => d.SourceId);
        var source = review.Source.Items.ToDictionary(i => i.SourceId);
        var seen = pending.Select(u => u.SourceId).ToHashSet();
        var operations = pending.Select(u => u.Command.OperationId).ToHashSet();
        foreach (var upload in part.Items)
        {
            var cmd = upload.Command;
            if (!selected.TryGetValue(upload.SourceId, out var decision) || !seen.Add(upload.SourceId) ||
                !Valid(cmd.OperationId) || !operations.Add(cmd.OperationId) || cmd.EntityId != decision.TargetId ||
                cmd.BaseVersion != null || cmd.Warnings != null || !Matches(source[upload.SourceId], cmd))
                throw Changed;
            pending.Add(upload);
        }
        if (part.Final != (selected.Count == seen.Count)) throw Changed;
        review.Parts.Add(digest);
        if (!part.Final)
        {
            session.Staging = JsonSerializer.Serialize(pending);
            session.State = "staged";
            return;
        }

        // Apply in the reviewed manifest order regardless of chunk boundaries. No destination data is
        // visible outside this transaction until all domain writes, mappings and sync receipts commit.
        var byId = pending.ToDictionary(u => u.SourceId);
        var available = review.Approval.Decisions.Where(d => d.Action == "link").Select(d => d.SourceId).ToHashSet();
        foreach (var item in review.Source.Items)
        {
            if (!byId.TryGetValue(item.SourceId, out var upload)) continue;
            var cmd = upload.Command;
            if (await stream.Lookup(scope, cmd.OperationId, null, ct) != null) throw Changed;
            if (item.Kind == "entry")
            {
                RequireReference("accountId", "ledger_account");
                RequireReference("categoryId", "category");
                void RequireReference(string field, string kind)
                {
                    if (!cmd.Payload.TryGetProperty(field, out var value) || value.ValueKind != JsonValueKind.String ||
                        !value.TryGetGuid(out var key) || !available.Contains(key) || source[key].Kind != kind) throw Changed;
                }
            }
            var effect = item.Kind == "task"
                ? await planning.Apply(scope.WorkspaceId, cmd, ct)
                : await finance.Import(scope, cmd, item.Kind == "category", ct);
            if (effect.Warning != null) throw new ApiFault(409, "guest.balance_review");
            if (effect.Error != null || effect.Changes.Length == 0) throw Changed;
            stream.Append(scope, cmd, effect);
            scope = scope with { Revision = checked(scope.Revision + 1) };
            store.Add(new GuestLink(scope.WorkspaceId, review.Source.SourceSpaceId, item.SourceId,
                cmd.EntityId, item.Kind, item.Version, item.Digest));
            available.Add(item.SourceId);
        }
        session.State = "completed";
        session.Staging = null;
    }

    private static bool Matches(GuestItem item, Command cmd)
    {
        if (GuestDigests.Item(cmd) != item.Digest) return false;
        var kind = cmd.Payload.TryGetProperty("kind", out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() : null;
        return item.Kind switch
        {
            "task" => cmd.Type == "CreateTask",
            "ledger_account" => cmd.Type == "CreateAccount" && kind is "cash" or "bank",
            "category" => cmd.Type == "CreateAccount" && kind is "income" or "expense",
            "entry" => cmd.Type is "RecordExpense" or "RecordIncome",
            _ => false
        };
    }
}
