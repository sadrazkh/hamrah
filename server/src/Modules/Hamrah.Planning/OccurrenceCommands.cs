using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands
{
    private void Schedule(Occurrence slot, Reminder? reminder, int minutes, List<Change> changes, Func<Guid>? reserve = null)
    {
        DateTimeOffset? instant = slot.PlannedTime is { } time
            ? CivilSchedule.Instant(slot.PlannedDate, time, slot.TimeZone) : null;
        if (instant == null || minutes < 0 || slot.State == "done")
        {
            if (reminder is not { State: "scheduled" }) return;
            reminder.State = "cancelled";
            reminder.Version++;
        }
        else
        {
            if (reminder == null)
            {
                reminder = new(slot.WorkspaceId, reserve?.Invoke() ?? Guid.CreateVersion7(), slot.Id, clock.GetUtcNow());
                db.Add(reminder);
            }
            else reminder.Version++;
            reminder.TriggerAt = instant.Value.AddMinutes(-minutes);
            reminder.MinutesBefore = minutes;
            reminder.State = "scheduled";
        }
        changes.Add(Project(reminder));
    }

    private async Task<Effect> Edit(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        var slot = await db.Set<Occurrence>().FindAsync([workspace, cmd.EntityId], ct);
        if (slot == null) return Missing;
        if (slot.Version.ToString() != cmd.BaseVersion) return Conflict("occurrence", slot.Id, slot.Version);
        var task = await db.Set<PlanTask>().FindAsync([workspace, slot.TaskId], ct)
            ?? throw new InvalidOperationException("Missing parent.");
        var reminder = await db.Set<Reminder>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspace && r.OccurrenceId == slot.Id, ct);
        var changes = new List<Change>();
        var minutes = slot.ReminderMinutes ?? task.ReminderMinutes ?? 10;

        switch (cmd.Type)
        {
            case "SetOccurrenceState":
                f.Only("state", "changedAt");
                var state = f.Text("state");
                if (state is not ("open" or "done")) throw new PlanInput();
                var stamp = f.Instant("changedAt");
                slot.State = state;
                slot.CompletedAt = state == "done" ? stamp : null;
                if (task.RuleId == null)
                {
                    task.State = state;
                    task.CompletedAt = slot.CompletedAt;
                    task.Version++;
                    changes.Add(Project(task));
                }
                break;
            case "MoveOccurrence":
                f.Only("plannedDate", "plannedTime", "timeZone");
                if (slot.State == "done") return new([], "occurrence.completed");
                slot.IsMoved = true;
                slot.PlannedDate = f.Date("plannedDate");
                slot.PlannedTime = f.Time("plannedTime");
                slot.TimeZone = f.Zone();
                var ends = await db.Set<Block>().Where(b => b.WorkspaceId == workspace && b.OccurrenceId == slot.Id
                    && b.Status == "active").Select(b => b.EndAt).ToArrayAsync(ct);
                if (ends.Any(end => !Fits(slot, end))) throw new PlanInput("block.deadline");
                if (task.RuleId == null)
                {
                    task.DueDate = slot.PlannedDate;
                    task.DueTime = slot.PlannedTime;
                    task.TimeZone = slot.TimeZone;
                    task.Version++;
                    changes.Add(Project(task));
                }
                break;
            default:
                f.Only("reminderMinutes");
                if (slot.State == "done" || slot.PlannedTime == null || !f.Has("reminderMinutes"))
                    throw new PlanInput();
                minutes = f.Number("reminderMinutes", -1, 10080, 10);
                slot.ReminderMinutes = minutes;
                break;
        }
        slot.Version++;
        Schedule(slot, reminder, minutes, changes);
        return new([Project(slot), .. changes]);
    }
}
