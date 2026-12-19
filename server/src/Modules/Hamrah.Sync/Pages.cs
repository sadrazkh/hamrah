using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Sync;

internal sealed partial class ChangeStream
{
    public async Task<object> Changes(Scope scope, string cursor, int limit, CancellationToken ct)
    {
        if (limit is < 1 or > 100) throw ApiFault.Invalid;
        var revision = Read(scope, cursor).Revision;
        var rows = await (from batch in db.Set<Batch>()
                          join receipt in db.Set<Receipt>() on new { batch.WorkspaceId, Id = batch.ReceiptId }
                              equals new { receipt.WorkspaceId, receipt.Id }
                          where batch.WorkspaceId == scope.WorkspaceId && batch.Epoch == scope.Epoch
                              && batch.Revision > revision && batch.Revision <= scope.Revision
                          orderby batch.Revision
                          select new { batch.Id, batch.Revision, batch.ChangeCount, receipt.OperationId })
            .Take(limit).ToArrayAsync(ct);
        if (rows.Length != Math.Min(scope.Revision - revision, limit)) throw Reset;
        var ids = rows.Select(r => r.Id).ToArray();
        var data = await db.Set<Payload>().AsNoTracking()
            .Where(p => p.WorkspaceId == scope.WorkspaceId && ids.Contains(p.BatchId))
            .OrderBy(p => p.Position).ToArrayAsync(ct);
        var lookup = data.ToLookup(p => p.BatchId);
        var batches = new List<object>();
        foreach (var row in rows)
        {
            var items = lookup[row.Id].ToArray();
            if (row.Revision != ++revision || items.Length != row.ChangeCount ||
                items.Where((p, index) => p.Position != index).Any()) throw Reset;
            batches.Add(new
            {
                revision = revision.ToString(), row.OperationId,
                changes = items.Select(p => new Change(p.TargetKind, p.TargetId, p.TargetVersion.ToString(),
                    p.Action, p.Action == "delete" ? null : JsonSerializer.Deserialize<JsonElement>(p.Value!))).ToArray()
            });
        }
        return new { scope.WorkspaceId, scope.Epoch, schemaVersion = 1, batches,
            nextCursor = Protect(scope, revision), hasMore = revision < scope.Revision };
    }

    public async Task<object> Snapshot(Scope scope, string? page, CancellationToken ct)
    {
        const int size = 100;
        var now = clock.GetUtcNow();
        var revision = scope.Revision;
        var offset = 0;
        var id = Guid.CreateVersion7();
        Change[] image;
        if (page == null)
        {
            await db.Set<Ticket>().Where(t => t.ExpiresAt <= now).ExecuteDeleteAsync(ct);
            var history = await db.Set<History>().AsNoTracking().Where(h => h.WorkspaceId == scope.WorkspaceId)
                .OrderBy(h => h.Id).ToArrayAsync(ct);
            image = [.. history.Select(Project), .. await assistant.Snapshot(scope.WorkspaceId, ct),
                .. await planning.Snapshot(scope.WorkspaceId, ct),
                .. await finance.Snapshot(scope.WorkspaceId, ct)];
            if (image.Length > size)
                db.Add(new Ticket(scope.WorkspaceId, id, scope.MemberId, scope.Epoch, revision,
                    JsonSerializer.Serialize(image, Wire.Options), now.AddMinutes(15)));
        }
        else
        {
            var mark = Read(scope, page, true);
            id = mark.Ticket!.Value;
            offset = mark.Offset;
            revision = mark.Revision;
            var ticket = await db.Set<Ticket>().AsNoTracking().SingleOrDefaultAsync(t =>
                t.WorkspaceId == scope.WorkspaceId && t.MemberId == scope.MemberId && t.Id == id &&
                t.Epoch == scope.Epoch && t.Revision == revision && t.ExpiresAt > now, ct) ?? throw Reset;
            image = JsonSerializer.Deserialize<Change[]>(ticket.Records, Wire.Options)!;
        }
        var records = image.Skip(offset).Take(size).ToArray();
        var asOfRevision = revision.ToString();
        if (offset + size < image.Length)
            return new { scope.WorkspaceId, scope.Epoch, schemaVersion = 1, asOfRevision, records,
                nextPageToken = Protect(scope, revision, id, offset + size) };
        return new { scope.WorkspaceId, scope.Epoch, schemaVersion = 1, asOfRevision, records,
            finalCursor = Protect(scope, revision) };
    }
}
