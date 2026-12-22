using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed record PlanProject(Guid WorkspaceId, Guid Id, string Title, DateOnly? StartsOn, DateOnly? DueOn,
    DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
    public string State { get; set; } = "active";
}

internal sealed record PlanGoal(Guid WorkspaceId, Guid Id, Guid? ProjectId, string Title, string Source,
    long Target, string Unit, DateOnly? DueOn, DateTimeOffset CreatedAt)
{
    public long Version { get; set; } = 1;
    public long ManualTotal { get; set; }
}

internal sealed record Progress(Guid WorkspaceId, Guid Id, Guid GoalId, long GoalVersion, long Delta,
    DateOnly MilestoneDay, DateTimeOffset LoggedAt);

internal sealed partial class PlanningDb
{
    private static void ConfigureProjects(ModelBuilder builder)
    {
        var project = builder.Entity<PlanProject>();
        project.ToTable("project", t => t.HasCheckConstraint("project_valid",
            "version > 0 AND state IN ('active','archived') AND starts_on <= due_on"));
        project.HasKey(p => new { p.WorkspaceId, p.Id });
        project.Property(p => p.Version).IsConcurrencyToken();
        project.HasIndex(p => new { p.WorkspaceId, p.State, p.DueOn });
        builder.Entity<PlanTask>().HasOne<PlanProject>().WithMany()
            .HasForeignKey(t => new { t.WorkspaceId, t.ProjectId }).OnDelete(DeleteBehavior.Restrict);
        var goal = builder.Entity<PlanGoal>();
        goal.ToTable("goal", t => t.HasCheckConstraint("goal_valid",
            "version > 0 AND target > 0 AND manual_total >= 0 AND (source = 'manual' OR " +
            "(source = 'finance' AND unit = 'IRR' AND manual_total = 0))"));
        goal.HasKey(g => new { g.WorkspaceId, g.Id });
        goal.Property(g => g.Version).IsConcurrencyToken();
        goal.HasOne<PlanProject>().WithMany().HasForeignKey(g => new { g.WorkspaceId, g.ProjectId })
            .OnDelete(DeleteBehavior.Restrict);
        var progress = builder.Entity<Progress>();
        progress.ToTable("goal_progress", t => t.HasCheckConstraint("progress_valid",
            "goal_version > 1 AND delta > 0"));
        progress.HasKey(x => new { x.WorkspaceId, x.Id });
        progress.HasIndex(x => new { x.WorkspaceId, x.GoalId, x.GoalVersion }).IsUnique();
        progress.HasOne<PlanGoal>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.GoalId })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
