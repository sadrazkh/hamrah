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
        // Private content is accepted only in the final transaction, never in the staging store.
        if (part.Items.Any(i => i.Command.Type == "writing.create"
            ? !part.Final || !review.Source.IncludePrivate || review.Source.WritingVersion != 1
            : i.Command.Payload.EnumerateObject().Any(p =>
                p.Value.ValueKind != JsonValueKind.String &&
                !(p.Name == "reminderMinutes" && p.Value.ValueKind == JsonValueKind.Number)) ||
            System.Text.Encoding.UTF8.GetByteCount(i.Command.Payload.GetRawText()) > (i.Command.Type == "ImportDuePlan" ? 16384 : 8192)))
            throw ApiFault.Invalid;
        if (part.BalanceReview != null && !part.Final) throw Changed;
        // Transport proof is excluded so a lost final response remains replayable after key rotation.
        var digest = GuestDigests.Hash(part with { BalanceReview = null });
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
        var consent = part.BalanceReview == null ? null : reviews.Read(part.BalanceReview);
        if (consent != null && (consent.PartDigest != digest || consent.Count is < 1 or > 250)) throw Changed;
        var warnings = new List<(Guid SourceId, BalanceWarning Warning)>();
        var byId = pending.ToDictionary(u => u.SourceId);
        var linked = review.Approval.Decisions.Where(d => d.Action == "link").Select(d => d.SourceId).ToHashSet();
        var available = new HashSet<Guid>();
        foreach (var item in review.Source.Items)
        {
            if (linked.Contains(item.SourceId)) available.Add(item.SourceId);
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
            var effect = item.Kind is "task" or "note" or "journal"
                ? await planning.Apply(scope.WorkspaceId, cmd, ct)
                : await finance.Import(scope, cmd, item.Kind == "category", ct);
            if (effect.Warning is { } warning)
            {
                // A warning stages no financial write. Recompute the same ordered prefix on every attempt.
                // Any mismatch throws before commit, rolling back all modules, including earlier flushes.
                warnings.Add((item.SourceId, warning));
                var prefix = GuestDigests.Hash(warnings.Select(w => new { w.SourceId, w.Warning }).ToArray());
                if (consent == null || warnings.Count > consent.Count)
                    throw new GuestBalanceReview(item.SourceId, warning,
                        reviews.Seal(new(digest, warnings.Count, prefix)));
                if (warnings.Count == consent.Count && consent.WarningsDigest != prefix) throw Changed;
                effect = await finance.Apply(scope, cmd with { Warnings = [warning] }, true, ct);
                if (effect.Warning != null) throw Changed;
            }
            if (effect.Error != null || effect.Changes.Length == 0) throw Changed;
            if (item.Kind == "due_plan")
                foreach (var slot in effect.Changes)
                    if (slot.Value!.Value.TryGetProperty("paymentId", out var value) &&
                        (!available.Contains(value.GetGuid()) || source[value.GetGuid()].Kind != "entry")) throw Changed;
            stream.Append(scope, cmd, effect);
            scope = scope with { Revision = checked(scope.Revision + 1) };
            store.Add(new GuestLink(scope.WorkspaceId, review.Source.SourceSpaceId, item.SourceId,
                cmd.EntityId, item.Kind, item.Version, item.Digest));
            available.Add(item.SourceId);
        }
        if (consent != null && consent.Count != warnings.Count) throw Changed;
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
            "due_plan" => cmd.Type == "ImportDuePlan",
            "task" => cmd.Type == "CreateTask",
            "note" or "journal" => cmd.Type == "writing.create" &&
                cmd.Payload.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Object &&
                content.TryGetProperty("day", out var day) &&
                day.ValueKind == (item.Kind == "note" ? JsonValueKind.Null : JsonValueKind.String),
            "ledger_account" => cmd.Type == "CreateAccount" && kind is "cash" or "bank",
            "category" => cmd.Type == "CreateAccount" && kind is "income" or "expense",
            "entry" => cmd.Type is "RecordExpense" or "RecordIncome",
            _ => false
        };
    }
}
