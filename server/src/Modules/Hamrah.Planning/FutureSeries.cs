using System.Globalization;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands
{
    private static bool IsLegacyMove(Occurrence slot, PlanTask task) =>
        slot.SlotKey != slot.PlannedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ||
        slot.PlannedTime != task.DueTime || slot.TimeZone != task.TimeZone;

    private async Task<Effect> Future(Guid workspace, Command cmd, Fields f, SeriesReview? review,
        CancellationToken ct)
    {
        f.Only("previewId", "fromOriginalDay", "frequency", "interval", "monthPolicy", "dueTime",
            "timeZone", "reminderMinutes");
        var previewId = f.Id("previewId");
        var preview = cmd.Type == "PreviewFutureSeries";
        if (preview ? previewId != cmd.OperationId : review == null) throw new PlanInput();
        var reserved = new Queue<Guid>(review?.NewIds ?? []);
        Guid Reserve() => preview ? Guid.CreateVersion7() :
            reserved.TryDequeue(out var id) ? id : throw new PlanInput("series.review_changed");

        var rule = await db.Set<Recurrence>().FindAsync([workspace, cmd.EntityId], ct);
        if (rule == null) return Missing;
        if (rule.Version.ToString() != cmd.BaseVersion) return Conflict("recurrence", rule.Id, rule.Version);
        var task = await db.Set<PlanTask>().SingleOrDefaultAsync(t => t.WorkspaceId == workspace &&
            t.RuleId == rule.Id, ct);
        if (task == null) return Missing;
        var from = f.Date("fromOriginalDay");
        if (from < rule.AnchorDate || from > rule.EndsOn) throw new PlanInput();
        var key = from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var slots = await db.Set<Occurrence>().Where(o => o.WorkspaceId == workspace && o.TaskId == task.Id &&
            string.Compare(o.SlotKey, key) >= 0).OrderBy(o => o.SlotKey).Take(367).ToArrayAsync(ct);
        if (slots.Length > 366) throw new PlanInput("series.range_too_large");
        if (slots.Length == 0 || slots[0].SlotKey != key) throw new PlanInput("series.boundary_missing");

        rule.Frequency = f.Text("frequency");
        rule.IntervalN = f.Number("interval", 1, 365, 1);
        rule.MonthPolicy = f.Text("monthPolicy");
        if (rule.Frequency is not ("daily" or "weekly" or "monthly" or "yearly") ||
            rule.MonthPolicy is not ("clamp" or "skip")) throw new PlanInput();
        var dates = CivilSchedule.Dates(rule, from.AddDays(-1), rule.EndsOn).ToHashSet();
        var time = f.Time("dueTime");
        var zone = f.Zone();
        if (time != null && zone == null || time == null && f.Has("reminderMinutes")) throw new PlanInput();
        int? minutes = time == null ? null : f.Number("reminderMinutes", -1, 10080, 10);
        var ids = slots.Select(o => o.Id).ToArray();
        var reminders = await db.Set<Reminder>().Where(r => r.WorkspaceId == workspace &&
            ids.Contains(r.OccurrenceId)).ToDictionaryAsync(r => r.OccurrenceId, ct);
        var blocks = await db.Set<Block>().Where(b => b.WorkspaceId == workspace &&
            b.OccurrenceId != null && ids.Contains(b.OccurrenceId.Value)).OrderBy(b => b.Id).ToArrayAsync(ct);
        var linked = blocks.ToLookup(b => b.OccurrenceId!.Value);
        var changes = new List<Change>();
        foreach (var slot in slots)
        {
            var day = DateOnly.ParseExact(slot.SlotKey, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            var retained = dates.Remove(day);
            // Null indicates a legacy row or archived task created before explicit move tracking.
            var moved = slot.IsMoved ?? IsLegacyMove(slot, task);
            if (slot.State == "done" || moved) continue;
            var reminder = reminders.GetValueOrDefault(slot.Id);
            if (!retained)
            {
                // A custom reminder is itself an exception when its original slot leaves the grid.
                if (slot.ReminderMinutes != null) continue;
                foreach (var block in linked[slot.Id])
                {
                    if (block.Status == "active") throw new PlanInput("task.active_blocks");
                    db.Entry(block).Property(b => b.OccurrenceId).CurrentValue = null;
                    block.Version++;
                    changes.Add(Project(block));
                }
                if (reminder != null)
                {
                    db.Remove(reminder);
                    changes.Add(Delete("reminder", reminder.Id, reminder.Version + 1));
                }
                db.Remove(slot);
                changes.Add(Delete("occurrence", slot.Id, slot.Version + 1));
                continue;
            }
            slot.IsMoved = false;
            slot.PlannedTime = time;
            slot.TimeZone = zone;
            if (linked[slot.Id].Any(b => b.Status == "active" && !Fits(slot, b.EndAt)))
                throw new PlanInput("block.deadline");
            slot.Version++;
            changes.Add(Project(slot));
            Schedule(slot, reminder, slot.ReminderMinutes ?? minutes ?? -1, changes, Reserve);
        }
        task.DueTime = time;
        task.TimeZone = zone;
        task.ReminderMinutes = minutes;
        task.Version++;
        rule.Version++;
        foreach (var date in dates.Order()) AddSlot(task, date, changes, Reserve);
        if (reserved.Count != 0) throw new PlanInput("series.review_changed");
        return new([Project(rule), Project(task), .. changes]);
    }
}
