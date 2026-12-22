using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed class TrashRetention(PlanningDb db, TimeProvider clock) : ITrashRetention
{
    public Task<int> Sweep(CancellationToken ct)
    {
        var cutoff = clock.GetUtcNow().AddDays(-30);
        return SweepBoth(cutoff, ct);
    }

    private async Task<int> SweepBoth(DateTimeOffset cutoff, CancellationToken ct)
    {
        var notes = await db.Set<PrivateNote>().Where(t => t.DeletedAt <= cutoff && t.Bundle != null)
            .ExecuteUpdateAsync(set => set.SetProperty(t => t.Bundle, (string?)null)
                .SetProperty(t => t.Version, t => t.Version + 1), ct);
        return notes + await db.Set<TrashedTask>().Where(t => t.DeletedAt <= cutoff && t.Bundle != null)
            .ExecuteUpdateAsync(set => set.SetProperty(t => t.Bundle, (string?)null), ct);
    }
}

internal sealed partial class PlanningCommands
{
    // Private storage format. Version independently from the public replication projections.
    private sealed record Archive(int Format, PlanTask Task, Recurrence? Rule, Occurrence[] Slots, Reminder[] Reminders);
    private static Archive ReadArchive(TrashedTask row)
    {
        var data = JsonSerializer.Deserialize<Archive>(row.Bundle!);
        if (data is not { Format: 1 } || data.Task.WorkspaceId != row.WorkspaceId || data.Task.Id != row.Id ||
            data.Task.RuleId != data.Rule?.Id || data.Rule != null && data.Rule.WorkspaceId != row.WorkspaceId ||
            data.Slots.Any(s => s.WorkspaceId != row.WorkspaceId || s.TaskId != row.Id) ||
            data.Reminders.Any(r => r.WorkspaceId != row.WorkspaceId))
            throw new InvalidOperationException("Invalid task archive.");
        return data;
    }

    public async Task<TrashPage> Trash(Guid workspace, Guid? after, CancellationToken ct)
    {
        var cutoff = clock.GetUtcNow().AddDays(-30);
        var query = db.Set<TrashedTask>().AsNoTracking().Where(t => t.WorkspaceId == workspace
            && t.DeletedAt > cutoff && t.Bundle != null);
        if (after is Guid last) query = query.Where(t => t.Id.CompareTo(last) > 0);
        var rows = await query.OrderBy(t => t.Id).Take(51).ToArrayAsync(ct);
        var items = rows.Take(50).Select(r => new TrashItem(r.Id, r.Version.ToString(), ReadArchive(r).Task.Title,
            r.DeletedAt, r.DeletedAt.AddDays(30))).ToArray();
        return new(items, rows.Length > 50 ? items[^1].TaskId : null);
    }

    private static Change Delete(string kind, Guid id, long version) =>
        new(kind, id, version.ToString(), "delete", null);

    private async Task<Effect> TrashCommand(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        if (cmd.Type == "TrashTask")
        {
            f.Only("calendarVersion");
            var task = await db.Set<PlanTask>().FindAsync([workspace, cmd.EntityId], ct);
            if (task == null) return Missing;
            if (task.Version.ToString() != cmd.BaseVersion) return Conflict("task", task.Id, task.Version);
            var calendar = await db.Set<CalendarState>().SingleOrDefaultAsync(c => c.WorkspaceId == workspace, ct);
            if (f.Counter("calendarVersion") != (calendar?.ScheduleVersion ?? 0))
                return calendar == null ? new([], "calendar.changed")
                    : new([], "calendar.changed", new("calendar_state", calendar.Id, calendar.ScheduleVersion.ToString()));
            return await ArchiveTask(task, ct);
        }

        f.Only();
        var row = await db.Set<TrashedTask>().FromSql($"""
            SELECT * FROM planning.task_trash WHERE workspace_id={workspace} AND id={cmd.EntityId} FOR UPDATE
            """).SingleOrDefaultAsync(ct);
        if (row?.Bundle == null) return Missing;
        if (row.Version.ToString() != cmd.BaseVersion) return Conflict("task", row.Id, row.Version);
        if (cmd.Type == "PurgeTask")
        {
            row.Version++;
            row.Bundle = null;
            return new([Delete("task", row.Id, row.Version)]);
        }
        if (row.DeletedAt.AddDays(30) <= clock.GetUtcNow()) return new([], "trash.expired");

        var archive = ReadArchive(row);
        var changes = new List<Change>();
        var restored = archive.Task;
        restored.Version = row.Version + 1;
        db.Add(restored);
        changes.Add(Project(restored));
        if (archive.Rule is { } rule)
        {
            rule.Version += 2;
            db.Add(rule);
            changes.Add(Project(rule));
        }
        foreach (var slot in archive.Slots)
        {
            if (archive.Rule != null)
                slot.IsMoved ??= IsLegacyMove(slot, restored);
            slot.Version += 2;
            db.Add(slot);
            changes.Add(Project(slot));
        }
        foreach (var reminder in archive.Reminders)
        {
            reminder.Version += 2;
            if (reminder.TriggerAt <= clock.GetUtcNow()) reminder.State = "cancelled";
            db.Add(reminder);
            changes.Add(Project(reminder));
        }
        db.Remove(row);
        return new([.. changes]);
    }

    private async Task<Effect> ArchiveTask(PlanTask task, CancellationToken ct)
    {
        var workspace = task.WorkspaceId;
        var slots = await db.Set<Occurrence>().Where(o => o.WorkspaceId == workspace && o.TaskId == task.Id)
            .ToArrayAsync(ct);
        var ids = slots.Select(o => o.Id).ToArray();
        var linked = await db.Set<Block>().Where(b => b.WorkspaceId == workspace &&
            b.OccurrenceId != null && ids.Contains(b.OccurrenceId.Value)).ToArrayAsync(ct);
        if (linked.Any(b => b.Status == "active")) return new([], "task.active_blocks");
        var reminders = await db.Set<Reminder>().Where(r => r.WorkspaceId == workspace && ids.Contains(r.OccurrenceId))
            .ToArrayAsync(ct);
        var rule = task.RuleId == null ? null : await db.Set<Recurrence>().FindAsync([workspace, task.RuleId.Value], ct);
        var version = task.Version + 1;
        db.Add(new TrashedTask(workspace, task.Id)
        {
            Version = version, DeletedAt = clock.GetUtcNow(),
            Bundle = JsonSerializer.Serialize(new Archive(1, task, rule, slots, reminders))
        });

        var changes = new List<Change>();
        foreach (var block in linked)
        {
            db.Entry(block).Property(b => b.OccurrenceId).CurrentValue = null;
            block.Version++;
            changes.Add(Project(block));
        }
        db.RemoveRange(reminders);
        db.RemoveRange(slots);
        db.Remove(task);
        changes.AddRange(reminders.Select(r => Delete("reminder", r.Id, r.Version + 1)));
        changes.AddRange(slots.Select(o => Delete("occurrence", o.Id, o.Version + 1)));
        changes.Add(Delete("task", task.Id, version));
        if (rule != null)
        {
            db.Remove(rule);
            changes.Add(Delete("recurrence", rule.Id, rule.Version + 1));
        }
        return new([.. changes], EntityVersion: version.ToString());
    }
}
