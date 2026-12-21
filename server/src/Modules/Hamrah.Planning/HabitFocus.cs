using System.Globalization;
using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed record Habit(Guid WorkspaceId, Guid Id, Guid RuleId, string Title,
    string Mode, int Target, string TimeZone);
internal sealed record HabitLog(Guid WorkspaceId, Guid Id, Guid HabitId, DateOnly LocalDate,
    string SlotKey, int Value, DateTimeOffset OccurredAt);
internal sealed record FocusSession(Guid WorkspaceId, Guid Id, DateTimeOffset StartedAt)
{
    public DateTimeOffset LastAt { get; set; } = StartedAt;
    public DateTimeOffset? StoppedAt { get; set; }
    public long PausedMilliseconds { get; set; }
    public long Version { get; set; } = 1;
    public string State { get; set; } = "running";
}

internal static class HabitFocusModels
{
    internal static void Map(ModelBuilder builder)
    {
        var habits = builder.Entity<Habit>();
        habits.ToTable("habit", t => t.HasCheckConstraint("habit_target",
            "target BETWEEN 1 AND 10000 AND (mode = 'counted' OR (mode = 'daily' AND target = 1))"));
        habits.HasKey(x => new { x.WorkspaceId, x.Id });
        habits.HasOne<Recurrence>().WithOne().HasForeignKey<Habit>(x => new { x.WorkspaceId, x.RuleId })
            .OnDelete(DeleteBehavior.Restrict);

        var logs = builder.Entity<HabitLog>();
        logs.ToTable("habit_log", t => t.HasCheckConstraint("habit_log_value", "value BETWEEN 1 AND 10000"));
        logs.HasKey(x => new { x.WorkspaceId, x.Id });
        logs.HasIndex(x => new { x.WorkspaceId, x.HabitId, x.LocalDate, x.SlotKey }).IsUnique();
        logs.HasOne<Habit>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.HabitId })
            .OnDelete(DeleteBehavior.Restrict);

        var focus = builder.Entity<FocusSession>();
        focus.ToTable("focus_session", t => t.HasCheckConstraint("focus_session_state", """
            version > 0 AND last_at >= started_at AND paused_milliseconds >= 0
            AND paused_milliseconds <= EXTRACT(EPOCH FROM (last_at - started_at)) * 1000
            AND ((state IN ('running','paused') AND stopped_at IS NULL)
              OR (state = 'stopped' AND stopped_at IS NOT NULL AND stopped_at = last_at))
            """));
        focus.HasKey(x => new { x.WorkspaceId, x.Id });
        focus.HasIndex(x => x.WorkspaceId).IsUnique().HasFilter("state IN ('running','paused')");
        focus.Property(x => x.Version).IsConcurrencyToken();
    }
}

internal sealed partial class PlanningCommands
{
    private static Change Project(Habit habit) => Wire.Upsert("habit", habit.Id, 1, new
        { habit.RuleId, habit.Title, habit.Mode, habit.Target, habit.TimeZone });

    private static Change Project(HabitLog log) => Wire.Upsert("habit_log", log.Id, 1, new
        { log.HabitId, log.LocalDate, log.SlotKey, log.Value, log.OccurredAt });

    private static Change Project(FocusSession focus) => Wire.Upsert("focus_session", focus.Id, focus.Version, new
    {
        focus.StartedAt, focus.LastAt, focus.StoppedAt, focus.State,
        pausedMilliseconds = focus.PausedMilliseconds.ToString(CultureInfo.InvariantCulture),
        activeMilliseconds = ((focus.LastAt - focus.StartedAt).Ticks / TimeSpan.TicksPerMillisecond
            - focus.PausedMilliseconds).ToString(CultureInfo.InvariantCulture)
    });

    private async Task<Change[]> HabitFocusImage(Guid workspace, CancellationToken ct)
    {
        var habits = await db.Set<Habit>().AsNoTracking().Where(x => x.WorkspaceId == workspace)
            .OrderBy(x => x.Id).ToArrayAsync(ct);
        var logs = await db.Set<HabitLog>().AsNoTracking().Where(x => x.WorkspaceId == workspace)
            .OrderBy(x => x.Id).ToArrayAsync(ct);
        var focus = await db.Set<FocusSession>().AsNoTracking().Where(x => x.WorkspaceId == workspace)
            .OrderBy(x => x.Id).ToArrayAsync(ct);
        return [.. habits.Select(Project), .. logs.Select(Project), .. focus.Select(Project)];
    }

    private Task<Effect> HabitFocus(Guid workspace, Command cmd, Fields fields, CancellationToken ct) =>
        cmd.Type switch
        {
            "CreateHabit" => CreateHabit(workspace, cmd, fields, ct),
            "CheckInHabit" => CheckInHabit(workspace, cmd, fields, ct),
            _ => ChangeFocus(workspace, cmd, fields, ct)
        };

    private async Task<Effect> CreateHabit(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        if (cmd.BaseVersion != null) throw new PlanInput();
        f.Only("title", "mode", "target", "timeZone", "anchorDate", "endsOn", "frequency",
            "calendar", "interval", "monthPolicy");
        var title = f.Text("title", 240).Trim();
        var mode = f.Text("mode");
        var target = f.Number("target", 1, 10000, 1);
        if (title.Length is 0 or > 240 || mode is not ("daily" or "counted") || mode == "daily" && target != 1)
            throw new PlanInput();
        var zone = f.Zone() ?? "Asia/Tehran";
        var rule = CivilSchedule.Rule(workspace, f, f.Date("anchorDate"), clock.GetUtcNow());
        if (rule.EndsOn.DayNumber - rule.AnchorDate.DayNumber > 365) throw new PlanInput("series.range_too_large");
        if (await db.Set<Habit>().AnyAsync(x => x.WorkspaceId == workspace && x.Id == cmd.EntityId, ct))
            return Conflict("habit", cmd.EntityId, 1);
        var habit = new Habit(workspace, cmd.EntityId, rule.Id, title, mode, target, zone);
        db.Add(rule);
        db.Add(habit);
        return new([Project(habit), Project(rule)], EntityVersion: "1");
    }

    private async Task<Effect> CheckInHabit(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        if (cmd.BaseVersion != null) throw new PlanInput();
        f.Only("habitId", "localDate", "occurredAt", "value");
        var habitId = f.Id("habitId");
        var habit = await db.Set<Habit>().SingleOrDefaultAsync(x => x.WorkspaceId == workspace && x.Id == habitId, ct);
        if (habit == null) return Missing;
        var day = f.Date("localDate");
        var occurred = f.Instant("occurredAt");
        var value = f.Number("value", 1, 10000, 1);
        var zone = CivilSchedule.Zone(habit.TimeZone);
        var actualDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(occurred, zone).DateTime);
        if (actualDate != day || habit.Mode == "daily" && value != 1) throw new PlanInput();
        var rule = await db.Set<Recurrence>().SingleAsync(x => x.WorkspaceId == workspace && x.Id == habit.RuleId, ct);
        if (day > rule.EndsOn || day < rule.AnchorDate ||
            !CivilSchedule.Dates(rule, day.AddDays(-1), day).Contains(day))
            return new([], "habit.slot_missing");

        var key = habit.Mode == "daily" ? "daily" : cmd.EntityId.ToString("D");
        var existing = await db.Set<HabitLog>().FirstOrDefaultAsync(x => x.WorkspaceId == workspace &&
            (x.Id == cmd.EntityId || x.HabitId == habit.Id && x.LocalDate == day && x.SlotKey == key), ct);
        if (existing != null) return Conflict("habit_log", existing.Id, 1);
        var log = new HabitLog(workspace, cmd.EntityId, habit.Id, day, key, value, occurred);
        db.Add(log);
        return new([Project(log)], EntityVersion: "1");
    }

    private async Task<Effect> ChangeFocus(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        f.Only("at");
        var at = f.Instant("at");
        at = at.AddTicks(-(at.Ticks % TimeSpan.TicksPerMillisecond));
        var sessions = db.Set<FocusSession>();
        var focus = await sessions.SingleOrDefaultAsync(x => x.WorkspaceId == workspace && x.Id == cmd.EntityId, ct);
        if (cmd.Type == "StartFocus")
        {
            if (cmd.BaseVersion != null) throw new PlanInput();
            if (focus != null) return Conflict("focus_session", focus.Id, focus.Version);
            if (await sessions.AnyAsync(x => x.WorkspaceId == workspace &&
                (x.StoppedAt == null || x.StoppedAt > at), ct)) return new([], "focus.overlap");
            focus = new(workspace, cmd.EntityId, at);
            db.Add(focus);
        }
        else
        {
            if (focus == null) return Missing;
            if (cmd.BaseVersion != focus.Version.ToString(CultureInfo.InvariantCulture))
                return Conflict("focus_session", focus.Id, focus.Version);
            if (at < focus.LastAt || focus.State == "stopped" ||
                cmd.Type == "PauseFocus" && focus.State != "running" ||
                cmd.Type == "ResumeFocus" && focus.State != "paused") return new([], "focus.transition_invalid");
            if (focus.State == "paused")
                focus.PausedMilliseconds += (at - focus.LastAt).Ticks / TimeSpan.TicksPerMillisecond;
            focus.State = cmd.Type switch { "PauseFocus" => "paused", "ResumeFocus" => "running", _ => "stopped" };
            focus.LastAt = at;
            if (focus.State == "stopped") focus.StoppedAt = at;
            focus.Version++;
        }
        return new([Project(focus)], EntityVersion: focus.Version.ToString(CultureInfo.InvariantCulture));
    }
}
