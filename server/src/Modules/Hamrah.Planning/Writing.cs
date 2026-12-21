using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands
{
    private sealed record WritingBundle(JsonElement[] Heads, WritingItem[] Items);

    private static WritingBundle Unpack(PrivateNote note) =>
        JsonSerializer.Deserialize<WritingBundle>(note.Bundle!, Wire.Options)
        ?? throw new InvalidOperationException("Invalid note storage.");

    public Task<Guid[]> ExistingWriting(Guid workspace, Guid[] sources, CancellationToken ct) =>
        db.Set<PrivateNote>().Where(n => n.WorkspaceId == workspace && sources.Contains(n.Id))
            .Select(n => n.Id).ToArrayAsync(ct);

    public async Task<WritingPage> Writing(Guid workspace, Guid? after, CancellationToken ct)
    {
        const int size = 10;
        var query = db.Set<PrivateNote>().AsNoTracking().Where(n => n.WorkspaceId == workspace);
        if (after is Guid last) query = query.Where(n => n.Id.CompareTo(last) > 0);
        var rows = await query.OrderBy(n => n.Id).Take(size + 1).ToArrayAsync(ct);
        var cutoff = clock.GetUtcNow().AddDays(-30);
        return new(rows.Take(size).Select(n =>
        {
            bool expired = n.Bundle == null || n.DeletedAt <= cutoff;
            var state = expired ? "purged" : n.DeletedAt != null ? "trashed" : "active";
            var data = state == "active" ? Unpack(n) : null;
            // Expiry is effective even between cleanup passes.
            long version = expired && n.Bundle != null ? n.Version + 1 : n.Version;
            return new WritingRecord(n.Id, version.ToString(CultureInfo.InvariantCulture), state,
                n.DeletedAt, data?.Heads, data?.Items);
        }).ToArray(), rows.Length > size ? rows[size - 1].Id : null);
    }

    private static Fields Exact(JsonElement element, params string[] names)
    {
        if (element.ValueKind != JsonValueKind.Object ||
            element.EnumerateObject().Count() != names.Length ||
            names.Any(n => !element.TryGetProperty(n, out _))) throw new PlanInput();
        return new Fields(element);
    }

    private static JsonElement Content(JsonElement payload)
    {
        var c = payload.GetProperty("content");
        var f = Exact(c, "title", "body", "day", "tags", "hidden");
        f.Text("title", 120);
        f.Flag("hidden");
        var body = c.GetProperty("body");
        var tags = c.GetProperty("tags");
        if (body.ValueKind != JsonValueKind.String || body.GetString() is not { Length: <= 4000 } text ||
            text.Contains('\0') || tags.ValueKind != JsonValueKind.Array || tags.GetArrayLength() > 10)
            throw new PlanInput();
        foreach (var tag in tags.EnumerateArray())
            if (tag.ValueKind != JsonValueKind.String || tag.GetString() is not { Length: <= 30 } value ||
                string.IsNullOrWhiteSpace(value) || value.Contains('\0')) throw new PlanInput();
        if (c.GetProperty("day").ValueKind != JsonValueKind.Null &&
            !DateOnly.TryParseExact(f.Text("day"), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            throw new PlanInput();
        return c.Clone();
    }

    private static WritingItem[] Checklist(JsonElement payload)
    {
        var items = payload.GetProperty("items");
        if (items.ValueKind != JsonValueKind.Array || items.GetArrayLength() > 20) throw new PlanInput();
        var seen = new HashSet<Guid>();
        return items.EnumerateArray().Select(i =>
        {
            var f = Exact(i, "itemId", "text", "done");
            var id = f.Id("itemId");
            if (!seen.Add(id)) throw new PlanInput();
            return new WritingItem(id, "1", f.Text("text", 200), f.Flag("done"));
        }).ToArray();
    }

    private static Effect WritingRefresh(PrivateNote note) =>
        new([Wire.Upsert("writing_revision", note.Id, note.Version, new { refresh = true })],
            EntityVersion: note.Version.ToString(CultureInfo.InvariantCulture));

    private async Task<Effect> WriteNote(Guid workspace, Command cmd, CancellationToken ct)
    {
        var p = cmd.Payload;
        // The expiry sweep does not take the workspace lock. Check the deadline under a row lock.
        var row = await db.Set<PrivateNote>().FromSql(
            $"SELECT * FROM planning.note WHERE workspace_id={workspace} AND id={cmd.EntityId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);
        var now = clock.GetUtcNow();
        if (row != null && (row.Bundle == null || row.DeletedAt <= now.AddDays(-30))) return new([], "writing.gone");
        if (cmd.Type == "writing.create")
        {
            if (cmd.BaseVersion != null) throw new PlanInput();
            if (row != null) return Conflict("writing_revision", row.Id, row.Version);
            Exact(p, "content", "items");
            var bundle = new WritingBundle([Content(p)], Checklist(p));
            var note = new PrivateNote(workspace, cmd.EntityId) { Bundle = JsonSerializer.Serialize(bundle, Wire.Options) };
            db.Add(note);
            return WritingRefresh(note);
        }
        if (row == null) return Missing;
        if (!long.TryParse(cmd.BaseVersion, NumberStyles.None, CultureInfo.InvariantCulture, out var basis)
            || basis <= 0 || basis.ToString(CultureInfo.InvariantCulture) != cmd.BaseVersion) throw new PlanInput();
        Effect Stale() => Conflict("writing_revision", row.Id, row.Version);
        if (basis < row.MinimumBase || basis > row.Version) return Stale();
        if (row.DeletedAt != null)
        {
            if (basis != row.Version || cmd.Type is not ("writing.restore" or "writing.purge")) return Stale();
            Exact(p);
            if (cmd.Type == "writing.purge") row.Bundle = null;
            else
            {
                row.DeletedAt = null;
                row.MinimumBase = row.Version + 1;
            }
        }
        else if (cmd.Type == "writing.trash")
        {
            if (basis != row.Version) return Stale();
            Exact(p);
            row.DeletedAt = now;
        }
        else
        {
            var bundle = Unpack(row);
            switch (cmd.Type)
            {
                case "writing.edit":
                case "writing.resolve":
                    Exact(p, "content");
                    bool resolve = cmd.Type == "writing.resolve";
                    if (resolve && (basis != row.Version || bundle.Heads.Length < 2)) return Stale();
                    bool append = !resolve && (basis != row.Version || bundle.Heads.Length > 1);
                    if (append && bundle.Heads.Length >= 16) return new([], "writing.review_required");
                    var content = Content(p);
                    bundle = bundle with { Heads = append ? [.. bundle.Heads, content] : [content] };
                    break;
                case "writing.check":
                    var f = Exact(p, "itemId", "itemVersion", "done");
                    var itemId = f.Id("itemId");
                    var index = Array.FindIndex(bundle.Items, i => i.ItemId == itemId);
                    if (index < 0 || bundle.Items[index].Version != f.Text("itemVersion")) return Stale();
                    bundle.Items[index] = bundle.Items[index] with
                    {
                        Version = (f.Counter("itemVersion") + 1).ToString(CultureInfo.InvariantCulture),
                        Done = f.Flag("done")
                    };
                    break;
                default: return Stale();
            }
            row.Bundle = JsonSerializer.Serialize(bundle, Wire.Options);
        }
        row.Version++;
        return WritingRefresh(row);
    }
}
