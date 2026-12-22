using System.Security.Cryptography;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Sync;

internal sealed partial class ChangeStream(SyncDb db, TimeProvider clock, IDataProtectionProvider protection,
    IPlanning planning, IFinance finance, IAssistant assistant) : IStream
{
    private Head head = null!;

    public async Task<Scope> Open(Guid workspace, Guid member, Guid device, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        head = await db.Set<Head>().FromSql(
            $"SELECT * FROM sync.sync_head WHERE workspace_id={workspace} FOR UPDATE").SingleAsync(ct);
        var cutoff = clock.GetUtcNow().AddDays(-180);
        var floor = head.MinRevision;
        // Prune only a contiguous expired prefix. Keep operation receipts for lost-response reconciliation.
        var oldest = await db.Set<Batch>().Where(b => b.WorkspaceId == workspace && b.Epoch == head.Epoch
                && b.Revision > head.MinRevision).OrderBy(b => b.Revision)
            .Select(b => new { b.CreatedAt, b.Revision }).FirstOrDefaultAsync(ct);
        if (oldest != null && oldest.CreatedAt < cutoff && oldest.Revision == floor + 1)
        {
            var prefix = await db.Set<Batch>().Where(b => b.WorkspaceId == workspace && b.Epoch == head.Epoch
                    && b.Revision > head.MinRevision).OrderBy(b => b.Revision)
                .Select(b => new { b.CreatedAt, b.Revision }).Take(500).ToArrayAsync(ct);
            foreach (var row in prefix)
            {
                if (row.Revision != floor + 1 || row.CreatedAt >= cutoff) break;
                floor = row.Revision;
            }
            await db.Set<Batch>().Where(b => b.WorkspaceId == workspace && b.Epoch == head.Epoch
                && b.Revision <= floor).ExecuteDeleteAsync(ct);
            db.Entry(head).Property(h => h.MinRevision).CurrentValue = floor;
        }
        return new(workspace, member, device, head.Epoch, head.Revision, floor);
    }

    private static object Canonical(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Array => element.EnumerateArray().Select(Canonical).ToArray(),
        JsonValueKind.Object => new SortedDictionary<string, object>(
            element.EnumerateObject().ToDictionary(p => p.Name, p => Canonical(p.Value)), StringComparer.Ordinal),
        _ => element
    };

    // Preserve v1 digests without warnings. Bind approvals separately when supplied.
    private static string Digest(Command command)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            command.OperationId, command.Type, command.EntityId, command.BaseVersion,
            Payload = command.Payload.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal)
                .Select(p => new { p.Name, Value = IPlanning.WritingCommands.Contains(command.Type) || command.Type is "ProposeMoves" or "ApplyProposal" or "ConfirmDraftItems"
                    ? Canonical(p.Value) : p.Value })
        });
        if (command.Warnings == null) return Convert.ToHexString(SHA256.HashData(bytes));
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(bytes);
        hash.AppendData(JsonSerializer.SerializeToUtf8Bytes(command.Warnings));
        return Convert.ToHexString(hash.GetHashAndReset());
    }

    public async Task<Outcome?> Lookup(Scope scope, Guid operation, Command? retry, CancellationToken ct)
    {
        var row = await db.Set<Receipt>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == scope.WorkspaceId && r.OperationId == operation, ct);
        if (row == null) return null;
        if (row.MemberId != scope.MemberId) throw ApiFault.Forbidden;
        if (retry != null && row.Digest != Digest(retry)) return new(operation, "rejected", "operation.reused");
        return JsonSerializer.Deserialize<Outcome>(row.Result, Wire.Options)!;
    }

    // Bind approval to the reviewed content and epoch, independent of its fresh transport ID.
    private static string ReviewDigest(Scope scope, Command command, BalanceWarning warning) =>
        Digest(command with { OperationId = scope.Epoch, Warnings = [warning] });

    public Task<bool> Reviewed(Scope scope, Command command, CancellationToken ct)
    {
        if (command.Warnings is not [BalanceWarning warning]) return Task.FromResult(false);
        var digest = ReviewDigest(scope, command, warning);
        return db.Set<Receipt>().AnyAsync(r => r.WorkspaceId == scope.WorkspaceId &&
            r.MemberId == scope.MemberId && r.ReviewDigest == digest, ct);
    }

    private static Change Project(History h) => Wire.Upsert("action_history", h.Id, 1, new
        { h.OperationId, h.TargetKind, h.TargetId, effect = "create", h.OccurredAt });

    public Change[] Track(Guid workspace, ApprovedItem[] items) => items.Select(item =>
    {
        var row = new History(workspace, Guid.CreateVersion7(), item.Action.OperationId,
            item.Action.Type == "CreateTask" ? "task" : "entry", item.Action.EntityId, clock.GetUtcNow());
        db.Add(row);
        return Project(row);
    }).ToArray();

    public Outcome Duplicate(Scope scope, Command command, Outcome original)
    {
        var duplicate = original with { OperationId = command.OperationId, Status = "alreadyApplied",
            OriginalOperationId = original.OperationId };
        db.Add(new Receipt(scope.WorkspaceId, Guid.CreateVersion7(), command.OperationId, scope.MemberId,
            Digest(command), JsonSerializer.Serialize(duplicate, Wire.Options), clock.GetUtcNow()));
        return duplicate;
    }

    public async Task Redact(Scope scope, Change[] changes, CancellationToken ct)
    {
        // Keep batch boundaries and unrelated effects. A stale snapshot must never revive erased content.
        foreach (var group in changes.Where(c => c.Action == "delete").GroupBy(c => c.Kind))
        {
            var ids = group.Select(c => c.Id).ToArray();
            var kind = group.Key;
            await db.Set<Payload>().Where(p => p.WorkspaceId == scope.WorkspaceId && p.TargetKind == kind
                    && ids.Contains(p.TargetId) && p.Action == "upsert")
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.Action, "delete")
                    .SetProperty(p => p.Value, (string?)null), ct);
        }
        await db.Set<Ticket>().Where(t => t.WorkspaceId == scope.WorkspaceId).ExecuteDeleteAsync(ct);
    }

    public Outcome Append(Scope scope, Command command, Effect effect)
    {
        var now = clock.GetUtcNow();
        var receiptId = Guid.CreateVersion7();
        var workspace = scope.WorkspaceId;
        var operation = command.OperationId;
        Outcome outcome;
        if (effect.Warning is { } warning)
            outcome = new(operation, "needsConfirmation", warning.Code, Warning: warning);
        else if (effect.Error != null)
        {
            outcome = effect.Conflict is { } target
                ? new(operation, "conflict", effect.Error, Current: [target])
                : new(operation, "rejected", effect.Error);
        }
        else if (command.Type == "PreviewAssistantChanges")
        {
            // The request digest binds the reviewed edits without retaining any proposed text.
            outcome = new(operation, "preview", "assistant.review", command.EntityId, "1", scope.Epoch,
                ResultIds: command.Payload.GetProperty("items").EnumerateArray()
                    .Select(x => x.GetProperty("targetId").GetGuid()).ToArray());
        }
        else if (command.Type == "PreviewFutureSeries")
        {
            // Reserve IDs for the exact reviewed expansion. Never retain civil times or titles in receipts.
            var fresh = effect.Changes.Where(c => c.Version == "1" && c.Kind is "occurrence" or "reminder")
                .Select(c => c.Id).ToArray();
            outcome = new(operation, "preview", "series.review", command.EntityId, command.BaseVersion,
                scope.Epoch, ResultIds: effect.Changes.Select(c => c.Id).ToArray(),
                SeriesReview: new(scope.Revision.ToString(), fresh, SeriesReview.Digest(effect.Changes)));
        }
        else
        {
            var revision = checked(scope.Revision + 1);
            db.Entry(head).Property(h => h.Revision).CurrentValue = revision;
            var batch = new Batch(workspace, Guid.CreateVersion7(), receiptId, scope.Epoch, revision,
                effect.Changes.Length, now);
            db.Add(batch);
            for (var i = 0; i < effect.Changes.Length; i++)
            {
                var change = effect.Changes[i];
                db.Add(new Payload(workspace, Guid.CreateVersion7(), batch.Id, i, change.Kind, change.Id,
                    long.Parse(change.Version), change.Value?.GetRawText()) { Action = change.Action });
            }
            outcome = new(operation, "accepted", EntityId: command.EntityId,
                EntityVersion: effect.EntityVersion ?? effect.Changes[0].Version, Epoch: scope.Epoch, Revision: revision.ToString(),
                ResultIds: effect.Changes.Select(c => c.Id).ToArray());
        }
        db.Add(new Receipt(workspace, receiptId, operation, scope.MemberId, Digest(command),
            JsonSerializer.Serialize(outcome, Wire.Options), now)
        {
            ReviewDigest = effect.Warning == null ? null : ReviewDigest(scope, command, effect.Warning)
        });
        return outcome.SeriesReview == null ? outcome : outcome with { PreviewChanges = effect.Changes };
    }

    private sealed record Bookmark(Guid Workspace, Guid Member, Guid Device, Guid Epoch, long Revision,
        Guid? Ticket, int Offset);

    private readonly IDataProtector protector = protection.CreateProtector("Hamrah.Sync.Cursor.v1");

    private string Protect(Scope scope, long revision, Guid? ticket = null, int offset = 0) =>
        protector.Protect(JsonSerializer.Serialize(new Bookmark(scope.WorkspaceId, scope.MemberId, scope.DeviceId,
            scope.Epoch, revision, ticket, offset)));

    private static ApiFault Reset => new(409, "sync.snapshot_required");

    private Bookmark Read(Scope scope, string token, bool page = false)
    {
        if (token is not { Length: > 0 and <= 1024 }) throw ApiFault.Invalid;
        Bookmark cursor;
        try { cursor = JsonSerializer.Deserialize<Bookmark>(protector.Unprotect(token)) ?? throw Reset; }
        catch (Exception e) when (e is CryptographicException or JsonException or FormatException) { throw Reset; }
        if (cursor.Workspace != scope.WorkspaceId || cursor.Member != scope.MemberId || cursor.Device != scope.DeviceId)
            throw ApiFault.Forbidden;
        if (cursor.Epoch != scope.Epoch || cursor.Revision < scope.Floor || cursor.Revision > scope.Revision ||
            page != cursor.Ticket.HasValue) throw Reset;
        return cursor;
    }

    public async Task Acknowledge(Scope scope, string cursor, CancellationToken ct)
    {
        var observed = Read(scope, cursor);
        var row = await db.Set<Cursor>().SingleOrDefaultAsync(c => c.WorkspaceId == scope.WorkspaceId &&
            c.MemberId == scope.MemberId && c.DeviceId == scope.DeviceId && c.Epoch == scope.Epoch, ct);
        if (row == null)
        {
            row = new(scope.WorkspaceId, Guid.CreateVersion7(), scope.MemberId, scope.DeviceId, scope.Epoch);
            db.Add(row);
        }
        if (observed.Revision < row.LastApplied) return;
        row.LastApplied = observed.Revision;
        row.AcknowledgedAt = clock.GetUtcNow();
    }
}
