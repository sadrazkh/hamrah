using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed class PlanningCommands(PlanningDb db, TimeProvider clock) : IPlanning
{
    private static Change Project(PlanTask t) => Wire.Upsert("task", t.Id, t.Version, new
    {
        t.Title, t.DueDate, dueTime = t.DueTime?.ToString("HH:mm", CultureInfo.InvariantCulture),
        t.TimeZone, priority = 0, splittable = false, t.State, t.CompletedAt
    });

    private static Change Project(Occurrence o) => Wire.Upsert("occurrence", o.Id, o.Version, new
    {
        o.TaskId, o.SlotKey, o.PlannedDate, plannedTime = o.PlannedTime?.ToString("HH:mm", CultureInfo.InvariantCulture),
        o.TimeZone, o.State, o.CompletedAt
    });

    public async Task<Change[]> Snapshot(Guid workspace, CancellationToken ct)
    {
        var tasks = await db.Set<PlanTask>().AsNoTracking().Where(t => t.WorkspaceId == workspace)
            .OrderBy(t => t.Id).ToArrayAsync(ct);
        var slots = await db.Set<Occurrence>().AsNoTracking().Where(o => o.WorkspaceId == workspace)
            .OrderBy(o => o.Id).ToArrayAsync(ct);
        return [.. tasks.Select(Project), .. slots.Select(Project)];
    }

    public async Task<Effect> Apply(Guid workspace, Command command, CancellationToken ct)
    {
        var p = command.Payload;
        var id = command.EntityId;
        Effect invalid = new([], "command.invalid");
        if (p.ValueKind != JsonValueKind.Object || id == default || id.Version is not (4 or 7)
            || p.EnumerateObject().Any(x => x.Value.ValueKind != JsonValueKind.String)) return invalid;
        string? Read(string key) => p.TryGetProperty(key, out var value) ? value.GetString() : null;
        if (command.Type == "CreateTask")
        {
            if (command.BaseVersion != null || p.EnumerateObject().Any(x =>
                x.Name is not ("title" or "dueDate" or "dueTime" or "timeZone"))) return invalid;
            var title = Read("title");
            var zone = Read("timeZone");
            if (string.IsNullOrWhiteSpace(title) || title.Length > 240 || title.Contains('\0') ||
                (zone != null && (zone.Length is 0 or > 80 || !TimeZoneInfo.TryFindSystemTimeZoneById(zone, out _))))
                return invalid;
            DateOnly? date = null;
            TimeOnly? time = null;
            if (Read("dueDate") is { } rawDate)
            {
                if (!DateOnly.TryParseExact(rawDate, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                        DateTimeStyles.None, out var d)) return invalid;
                date = d;
            }
            if (Read("dueTime") is { } rawTime)
            {
                if (date == null || zone == null || !TimeOnly.TryParseExact(rawTime, "HH:mm",
                    CultureInfo.InvariantCulture, DateTimeStyles.None, out var t)) return invalid;
                time = t;
            }
            if (await db.Set<PlanTask>().FindAsync([workspace, id], ct) is { } existing)
                return new([], "entity.exists", new("task", id, existing.Version.ToString()));
            var task = new PlanTask(workspace, id, title, date, time, zone, clock.GetUtcNow());
            db.Add(task);
            if (date == null) return new([Project(task)]);
            var occurrence = new Occurrence(workspace, Guid.CreateVersion7(), id, "once", date.Value,
                time, zone, task.CreatedAt);
            db.Add(occurrence);
            return new([Project(task), Project(occurrence)]);
        }
        if (command.Type != "SetOccurrenceState") return new([], "command.unsupported");
        var state = Read("state");
        if (p.EnumerateObject().Count() != 2 || state is not ("open" or "done") ||
            !p.TryGetProperty("changedAt", out var changed) || !changed.TryGetDateTimeOffset(out var stamp) ||
            !(changed.GetString()!.EndsWith('Z') || changed.GetString()![^6] is '+' or '-') ||
            !long.TryParse(command.BaseVersion, out var version) || version < 1 ||
            version.ToString() != command.BaseVersion) return invalid;
        var target = await db.Set<Occurrence>().FindAsync([workspace, id], ct);
        if (target == null) return new([], "target.missing");
        if (target.Version != version)
            return new([], "version.changed", new("occurrence", id, target.Version.ToString()));
        var parent = await db.Set<PlanTask>().FindAsync([workspace, target.TaskId], ct)
            ?? throw new InvalidOperationException("Missing parent.");
        parent.State = target.State = state;
        parent.CompletedAt = target.CompletedAt = state == "done" ? stamp.ToUniversalTime() : null;
        parent.Version++;
        target.Version++;
        return new([Project(target), Project(parent)]);
    }
}
