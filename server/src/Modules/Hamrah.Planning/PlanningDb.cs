using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Planning;

public static class Registration
{
    public static void AddPlanning(this IServiceCollection services)
    {
        services.Register<PlanningDb>("planning");
        services.AddScoped<IPlanningErasure, PlanningErasure>();
        services.AddScoped<IPlanning, PlanningCommands>();
        services.AddScoped<ITrashRetention, TrashRetention>();
    }
}

internal sealed record PlanTask(Guid WorkspaceId, Guid Id, string Title, DateOnly? DueDate, TimeOnly? DueTime,
    string? TimeZone, DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
    public string State { get; set; } = "open";
    public DateTimeOffset? CompletedAt { get; set; }
    public Guid? ProjectId { get; set; }
    public Guid? RuleId { get; init; }
    public int? ReminderMinutes { get; set; }
    public DateOnly? DueDate { get; set; } = DueDate;
    public TimeOnly? DueTime { get; set; } = DueTime;
    public string? TimeZone { get; set; } = TimeZone;
}

internal sealed record Occurrence(Guid WorkspaceId, Guid Id, Guid TaskId, string SlotKey, DateOnly PlannedDate,
    TimeOnly? PlannedTime, string? TimeZone, DateTimeOffset CreatedAt)
{
    public int? ReminderMinutes { get; set; }
    public bool? IsMoved { get; set; }
    public DateOnly PlannedDate { get; set; } = PlannedDate;
    public TimeOnly? PlannedTime { get; set; } = PlannedTime;
    public string? TimeZone { get; set; } = TimeZone;
    public long Version { get; set; } = 1;
    public string State { get; set; } = "open";
    public DateTimeOffset? CompletedAt { get; set; }
}

internal sealed record Recurrence(Guid WorkspaceId, Guid Id, string Calendar, string Frequency, int IntervalN,
    DateOnly AnchorDate, int AnchorDay, string MonthPolicy, DateTimeOffset CreatedAt)
{
    public string Frequency { get; set; } = Frequency;
    public int IntervalN { get; set; } = IntervalN;
    public string MonthPolicy { get; set; } = MonthPolicy;
    public DateOnly EndsOn { get; set; }
    public long Version { get; set; } = 1;
}

internal sealed record CalendarState(Guid WorkspaceId, Guid Id)
{
    public long ScheduleVersion { get; set; }
}

internal sealed record Reminder(Guid WorkspaceId, Guid Id, Guid OccurrenceId, DateTimeOffset CreatedAt)
{
    public int MinutesBefore { get; set; }
    public DateTimeOffset TriggerAt { get; set; }
    public string State { get; set; } = "scheduled";
    public long Version { get; set; } = 1;
}

internal sealed record TrashedTask(Guid WorkspaceId, Guid Id)
{
    public DateTimeOffset DeletedAt { get; set; }
    public long Version { get; set; }
    public string? Bundle { get; set; }
}

internal sealed record PrivateNote(Guid WorkspaceId, Guid Id)
{
    public long Version { get; set; } = 1;
    public long MinimumBase { get; set; } = 1;
    public DateTimeOffset? DeletedAt { get; set; }
    public string? Bundle { get; set; }
}

internal sealed partial class PlanningDb(DbContextOptions<PlanningDb> options) : DbContext(options), IParticipant
{
    public DbContext Context => this;
    public int Order => 15;

    protected override void OnModelCreating(ModelBuilder builder)
    {
        builder.HasDefaultSchema("planning");
        var task = builder.Entity<PlanTask>();
        task.ToTable("task", t => t.HasCheckConstraint("task_state", "version > 0 AND state IN ('open','done')"));
        task.HasKey(t => new { t.WorkspaceId, t.Id });
        task.Property(t => t.Title).HasMaxLength(240);
        task.Property(t => t.Version).IsConcurrencyToken();
        ConfigureProjects(builder);
        var occurrence = builder.Entity<Occurrence>();
        occurrence.ToTable("occurrence", t => t.HasCheckConstraint("occurrence_state",
            "version > 0 AND state IN ('open','done')"));
        occurrence.HasKey(o => new { o.WorkspaceId, o.Id });
        occurrence.HasOne<PlanTask>().WithMany().HasForeignKey(o => new { o.WorkspaceId, o.TaskId })
            .OnDelete(DeleteBehavior.Restrict);
        occurrence.HasIndex(o => new { o.WorkspaceId, o.TaskId, o.SlotKey }).IsUnique();
        occurrence.Property(o => o.Version).IsConcurrencyToken();
        occurrence.HasIndex(o => new { o.WorkspaceId, o.PlannedDate, o.PlannedTime, o.Id });
        var rule = builder.Entity<Recurrence>();
        rule.ToTable("recurrence", t => t.HasCheckConstraint("valid_rule", """
            version > 0 AND interval_n BETWEEN 1 AND 365 AND anchor_day BETWEEN 1 AND 31
            AND calendar IN ('persian','gregorian') AND frequency IN ('daily','weekly','monthly','yearly')
            AND month_policy IN ('clamp','skip') AND ends_on >= anchor_date
            """));
        rule.HasKey(r => new { r.WorkspaceId, r.Id });
        rule.Property(r => r.Version).IsConcurrencyToken();
        task.HasOne<Recurrence>().WithOne().HasForeignKey<PlanTask>(t => new { t.WorkspaceId, t.RuleId })
            .OnDelete(DeleteBehavior.Restrict);
        var calendar = builder.Entity<CalendarState>();
        calendar.ToTable("calendar_state", t => t.HasCheckConstraint("calendar_positive", "schedule_version > 0"));
        calendar.HasKey(c => new { c.WorkspaceId, c.Id });
        calendar.HasIndex(c => c.WorkspaceId).IsUnique();
        calendar.Property(c => c.ScheduleVersion).IsConcurrencyToken();
        var reminder = builder.Entity<Reminder>();
        reminder.ToTable("reminder", t => t.HasCheckConstraint("valid_reminder",
            "version > 0 AND minutes_before BETWEEN 0 AND 10080 AND state IN ('scheduled','cancelled')"));
        reminder.HasKey(x => new { x.WorkspaceId, x.Id });
        reminder.HasOne<Occurrence>().WithOne().HasForeignKey<Reminder>(x => new { x.WorkspaceId, x.OccurrenceId })
            .OnDelete(DeleteBehavior.Restrict);
        reminder.HasIndex(x => new { x.WorkspaceId, x.TriggerAt }).HasFilter("state='scheduled'");
        reminder.Property(x => x.Version).IsConcurrencyToken();
        var trash = builder.Entity<TrashedTask>();
        trash.ToTable("task_trash", t => t.HasCheckConstraint("trash_version", "version > 0"));
        trash.HasKey(t => new { t.WorkspaceId, t.Id });
        trash.Property(t => t.Bundle).HasColumnType("jsonb");
        trash.Property(t => t.Version).IsConcurrencyToken();
        trash.HasIndex(t => t.DeletedAt).HasFilter("bundle IS NOT NULL");
        var note = builder.Entity<PrivateNote>();
        note.ToTable("note", t => t.HasCheckConstraint("note_lifecycle", """
            minimum_base BETWEEN 1 AND version AND (deleted_at IS NOT NULL OR bundle IS NOT NULL)
            """));
        note.HasKey(t => new { t.WorkspaceId, t.Id });
        note.Property(t => t.Bundle).HasColumnType("jsonb");
        note.Property(t => t.Version).IsConcurrencyToken();
        note.HasIndex(t => t.DeletedAt).HasFilter("deleted_at IS NOT NULL AND bundle IS NOT NULL");
        CalendarModels.Map(builder);
        HabitFocusModels.Map(builder);
        builder.UseColumnNames();
    }
}
