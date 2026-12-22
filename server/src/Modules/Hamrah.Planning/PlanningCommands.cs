using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands(PlanningDb db, TimeProvider clock) : IPlanning
{
    private static Change Project(PlanTask t) => Wire.Upsert("task", t.Id, t.Version, new
    {
        t.Title, t.DueDate, dueTime = t.DueTime?.ToString("HH:mm", CultureInfo.InvariantCulture),
        t.TimeZone, priority = 0, splittable = false, t.State, t.CompletedAt, t.RuleId, t.ReminderMinutes, t.ProjectId
    });

    private static Change Project(Occurrence o) => Wire.Upsert("occurrence", o.Id, o.Version, new
    {
        o.TaskId, o.SlotKey, o.PlannedDate, plannedTime = o.PlannedTime?.ToString("HH:mm", CultureInfo.InvariantCulture),
        o.TimeZone, o.State, o.CompletedAt, o.ReminderMinutes
    });

    private static Change Project(Recurrence r) => Wire.Upsert("recurrence", r.Id, r.Version, new
        { r.Calendar, r.Frequency, interval = r.IntervalN, r.AnchorDate, r.AnchorDay, r.MonthPolicy, r.EndsOn });

    private static Change Project(Reminder r) => Wire.Upsert("reminder", r.Id, r.Version, new
        { r.OccurrenceId, r.TriggerAt, r.MinutesBefore, r.State, channel = "inApp" });

    private static Change Project(CalendarState c) => Wire.Upsert("calendar_state", c.Id, c.ScheduleVersion,
        new { scheduleVersion = c.ScheduleVersion.ToString() });

    public Task<Guid[]> Retired(Guid workspace, Guid[] sources, CancellationToken ct) =>
        db.Set<TrashedTask>().Where(t => t.WorkspaceId == workspace && sources.Contains(t.Id))
            .Select(t => t.Id).ToArrayAsync(ct);

    public async Task<bool> HasPlans(Guid workspace, CancellationToken ct) =>
        await db.Set<PlanProject>().AnyAsync(t => t.WorkspaceId == workspace, ct) ||
        await db.Set<PlanGoal>().AnyAsync(t => t.WorkspaceId == workspace, ct) ||
        await db.Set<PlanTask>().AnyAsync(t => t.WorkspaceId == workspace, ct) ||
        await db.Set<CalendarState>().AnyAsync(t => t.WorkspaceId == workspace, ct) ||
        await db.Set<TrashedTask>().AnyAsync(t => t.WorkspaceId == workspace, ct) ||
        await db.Set<PrivateNote>().AnyAsync(t => t.WorkspaceId == workspace, ct);

    public void DiscardStagedChanges() => db.ChangeTracker.Clear();

    public async Task<Target?> Calendar(Guid workspace, CancellationToken ct)
    {
        var current = await db.Set<CalendarState>().AsNoTracking()
            .SingleOrDefaultAsync(c => c.WorkspaceId == workspace, ct);
        return current == null ? null : new("calendar_state", current.Id, current.ScheduleVersion.ToString());
    }

    public async Task<Change[]> Snapshot(Guid workspace, CancellationToken ct)
    {
        var tasks = await db.Set<PlanTask>().AsNoTracking().Where(t => t.WorkspaceId == workspace)
            .OrderBy(t => t.Id).ToArrayAsync(ct);
        var slots = await db.Set<Occurrence>().AsNoTracking().Where(o => o.WorkspaceId == workspace)
            .OrderBy(o => o.Id).ToArrayAsync(ct);
        var rules = await db.Set<Recurrence>().AsNoTracking().Where(r => r.WorkspaceId == workspace)
            .OrderBy(r => r.Id).ToArrayAsync(ct);
        var reminders = await db.Set<Reminder>().AsNoTracking().Where(r => r.WorkspaceId == workspace)
            .OrderBy(r => r.Id).ToArrayAsync(ct);
        var calendar = await db.Set<CalendarState>().AsNoTracking().Where(c => c.WorkspaceId == workspace)
            .ToArrayAsync(ct);
        return [.. await ProjectImage(workspace, ct), .. rules.Select(Project), .. tasks.Select(Project), .. slots.Select(Project),
            .. reminders.Select(Project), .. calendar.Select(Project), .. await CalendarImage(workspace, ct),
            .. await HabitFocusImage(workspace, ct)];
    }

    private static Effect Conflict(string kind, Guid id, long version) =>
        new([], "version.changed", new(kind, id, version.ToString()));

    private static Effect Missing => new([], "target.missing");

    public async Task<Effect> Apply(Guid workspace, Command command, CancellationToken ct, SeriesReview? review = null)
    {
        if (db.Database.CurrentTransaction == null) throw new InvalidOperationException("Transaction required.");
        if (command.Payload.ValueKind != JsonValueKind.Object || command.EntityId.Version is not (4 or 7))
            return new([], "command.invalid");
        try
        {
            var fields = new Fields(command.Payload);
            if (IPlanning.WritingCommands.Contains(command.Type))
                return await WriteNote(workspace, command, ct);
            if (command.Type is "CreateProject" or "ArchiveProject" or "SetTaskProject" or
                "CreateGoal" or "LogGoalProgress") return await Projects(workspace, command, fields, ct);
            if (command.Type is "CreateHabit" or "CheckInHabit" or
                "StartFocus" or "PauseFocus" or "ResumeFocus" or "StopFocus")
                return await HabitFocus(workspace, command, fields, ct);
            var result = command.Type switch
            {
                "CreateTask" or "CreateRecurringTask" => await Create(workspace, command, fields, ct),
                "TrashTask" or "RestoreTask" or "PurgeTask" => await TrashCommand(workspace, command, fields, ct),
                "CreateBlock" or "SetBlockLock" or "CancelBlock" => await ChangeBlock(workspace, command, fields, ct),
                "ProposeMoves" or "ApplyProposal" => await Propose(workspace, command, fields, ct),
                "PreviewFutureSeries" or "ApplyFutureSeries" => await Future(workspace, command, fields, review, ct),
                "ExtendRecurrence" => await Extend(workspace, command, fields, ct),
                "MoveOccurrence" or "SetOccurrenceState" or "SetReminder" => await Edit(workspace, command, fields, ct),
                _ => new Effect([], "command.unsupported")
            };
            if (result.Error != null || command.Type is "SetReminder" or "ProposeMoves" or "PurgeTask" ||
                command.Type == "CreateTask" && !fields.Has("dueDate")) return result;
            var calendar = db.Set<CalendarState>().Local.SingleOrDefault(c => c.WorkspaceId == workspace)
                ?? await db.Set<CalendarState>().SingleOrDefaultAsync(c => c.WorkspaceId == workspace, ct);
            if (calendar == null)
            {
                calendar = new(workspace, Guid.CreateVersion7());
                db.Add(calendar);
            }
            calendar.ScheduleVersion++;
            var batch = result with { Changes = [.. result.Changes, Project(calendar)] };
            if (command.Type == "PreviewFutureSeries") DiscardStagedChanges();
            if (review != null && SeriesReview.Digest(batch.Changes) != review.ChangeDigest)
                throw new PlanInput("series.review_changed");
            return batch;
        }
        catch (PlanInput e)
        {
            // A rejected command may persist a receipt, never any staged planning writes.
            db.ChangeTracker.Clear();
            return new([], e.Message);
        }
    }

    private async Task<Effect> Create(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        if (cmd.BaseVersion != null) throw new PlanInput();
        var recurring = cmd.Type == "CreateRecurringTask";
        if (recurring)
            f.Only("title","dueDate","dueTime","timeZone","reminderMinutes","frequency","interval",
                "endsOn","calendar","monthPolicy");
        else f.Only("title","dueDate","dueTime","timeZone","reminderMinutes");
        var title = f.Text("title", 240);
        var zone = f.Zone();
        DateOnly? date = f.Has("dueDate") ? f.Date("dueDate") : null;
        var time = f.Time("dueTime");
        if ((time != null && (date == null || zone == null)) || (time == null && f.Has("reminderMinutes"))
            || (recurring && date == null)) throw new PlanInput();
        if (await db.Set<PlanTask>().FindAsync([workspace, cmd.EntityId], ct) is { } existing)
            return new([], "entity.exists", new("task", cmd.EntityId, existing.Version.ToString()));
        if (await db.Set<TrashedTask>().AnyAsync(t => t.WorkspaceId == workspace && t.Id == cmd.EntityId, ct))
            return new([], "task.retired");
        var now = clock.GetUtcNow();
        var rule = recurring ? CivilSchedule.Rule(workspace, f, date!.Value, now) : null;
        var task = new PlanTask(workspace, cmd.EntityId, title, date, time, zone, now)
        {
            RuleId = rule?.Id, ReminderMinutes = time == null ? null : f.Number("reminderMinutes", -1, 10080, 10)
        };
        db.Add(task);
        var changes = new List<Change> { Project(task) };
        if (rule != null)
        {
            db.Add(rule);
            changes.Add(Project(rule));
            foreach (var day in CivilSchedule.Dates(rule, rule.AnchorDate.AddDays(-1), rule.EndsOn))
                AddSlot(task, day, changes);
        }
        else if (date.HasValue) AddSlot(task, date.Value, changes);
        return new([.. changes]);
    }

    private async Task<Effect> Extend(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        f.Only("endsOn");
        var rule = await db.Set<Recurrence>().FindAsync([workspace, cmd.EntityId], ct);
        if (rule == null) return Missing;
        if (cmd.BaseVersion != rule.Version.ToString()) return Conflict("recurrence", rule.Id, rule.Version);
        var through = f.Date("endsOn");
        if (through <= rule.EndsOn) return new([], "series.not_extended");
        var task = await db.Set<PlanTask>().SingleOrDefaultAsync(t => t.WorkspaceId == workspace && t.RuleId == rule.Id, ct);
        if (task == null) return Missing;
        var changes = new List<Change>();
        foreach (var day in CivilSchedule.Dates(rule, rule.EndsOn, through)) AddSlot(task, day, changes);
        rule.EndsOn = through;
        rule.Version++;
        return new([Project(rule), .. changes]);
    }

    private void AddSlot(PlanTask task, DateOnly day, List<Change> changes, Func<Guid>? reserve = null)
    {
        var key = task.RuleId == null ? "once" : day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var slot = new Occurrence(task.WorkspaceId, reserve?.Invoke() ?? Guid.CreateVersion7(), task.Id, key, day,
            task.DueTime, task.TimeZone, clock.GetUtcNow()) { IsMoved = false };
        db.Add(slot);
        changes.Add(Project(slot));
        if (slot.PlannedTime.HasValue) Schedule(slot, null, task.ReminderMinutes ?? 10, changes, reserve);
    }
}
