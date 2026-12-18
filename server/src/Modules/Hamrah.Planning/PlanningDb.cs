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
        services.AddScoped<IPlanning, PlanningCommands>();
    }
}

internal sealed record PlanTask(Guid WorkspaceId, Guid Id, string Title, DateOnly? DueDate, TimeOnly? DueTime,
    string? TimeZone, DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
    public string State { get; set; } = "open";
    public DateTimeOffset? CompletedAt { get; set; }
}

internal sealed record Occurrence(Guid WorkspaceId, Guid Id, Guid TaskId, string SlotKey, DateOnly PlannedDate,
    TimeOnly? PlannedTime, string? TimeZone, DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
    public string State { get; set; } = "open";
    public DateTimeOffset? CompletedAt { get; set; }
}

internal sealed class PlanningDb(DbContextOptions<PlanningDb> options) : DbContext(options), IParticipant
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
        var occurrence = builder.Entity<Occurrence>();
        occurrence.ToTable("occurrence", t => t.HasCheckConstraint("occurrence_state",
            "version > 0 AND state IN ('open','done')"));
        occurrence.HasKey(o => new { o.WorkspaceId, o.Id });
        occurrence.HasOne<PlanTask>().WithMany().HasForeignKey(o => new { o.WorkspaceId, o.TaskId })
            .OnDelete(DeleteBehavior.Restrict);
        occurrence.HasIndex(o => new { o.WorkspaceId, o.TaskId, o.SlotKey }).IsUnique();
        occurrence.Property(o => o.Version).IsConcurrencyToken();
        builder.UseColumnNames();
    }
}
