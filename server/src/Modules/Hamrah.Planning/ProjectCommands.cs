using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands
{
    private static Change Project(PlanProject p) => Wire.Upsert("project", p.Id, p.Version,
        new { p.Title, p.StartsOn, p.DueOn, p.State });
    private static Change Project(PlanGoal g) => Wire.Upsert("goal", g.Id, g.Version, new
    {
        g.ProjectId, g.Title, g.Source, target = g.Target.ToString(), g.Unit, g.DueOn,
        manualTotal = g.Source == "manual" ? g.ManualTotal.ToString() : null
    });
    private static Change Project(Progress p) => Wire.Upsert("goal_progress", p.Id, 1, new
    {
        p.GoalId, goalVersion = p.GoalVersion.ToString(), delta = p.Delta.ToString(), p.MilestoneDay, p.LoggedAt
    });

    public Task<GoalReference?> FindGoal(Guid workspace, Guid id, CancellationToken ct) =>
        db.Set<PlanGoal>().Where(g => g.WorkspaceId == workspace && g.Id == id)
            .Select(g => new GoalReference(g.Id, g.ProjectId, g.Source, g.Target, g.Unit, g.Version,
                db.Set<PlanProject>().Any(p => p.WorkspaceId == workspace && p.Id == g.ProjectId && p.State == "archived")))
            .SingleOrDefaultAsync(ct);

    private async Task<Change[]> ProjectImage(Guid workspace, CancellationToken ct)
    {
        var projects = await db.Set<PlanProject>().AsNoTracking().Where(p => p.WorkspaceId == workspace)
            .OrderBy(p => p.Id).ToArrayAsync(ct);
        var goals = await db.Set<PlanGoal>().AsNoTracking().Where(p => p.WorkspaceId == workspace)
            .OrderBy(p => p.Id).ToArrayAsync(ct);
        var history = await db.Set<Progress>().AsNoTracking().Where(p => p.WorkspaceId == workspace)
            .OrderBy(p => p.GoalId).ThenBy(p => p.GoalVersion).ToArrayAsync(ct);
        return [.. projects.Select(Project), .. goals.Select(Project), .. history.Select(Project)];
    }

    private async Task<Effect> Projects(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        var id = cmd.EntityId;
        var now = clock.GetUtcNow();
        var projects = db.Set<PlanProject>();
        var goals = db.Set<PlanGoal>();
        DateOnly? Day(string key) => f.Has(key) ? f.Date(key) : null;

        if (cmd.Type is "CreateProject" or "ArchiveProject")
        {
            var project = await projects.FindAsync([workspace, id], ct);
            if (cmd.Type == "CreateProject")
            {
                f.Only("title", "startsOn", "dueOn");
                if (project != null) return Conflict("project", id, project.Version);
                if (cmd.BaseVersion != null || Day("startsOn") > Day("dueOn")) throw new PlanInput();
                project = new(workspace, id, f.Text("title", 240), Day("startsOn"), Day("dueOn"), now);
                projects.Add(project);
            }
            else
            {
                f.Only();
                if (project == null) return Missing;
                if (cmd.BaseVersion != project.Version.ToString()) return Conflict("project", id, project.Version);
                if (project.State == "archived") throw new PlanInput("project.archived");
                project.State = "archived";
                project.Version++;
            }
            return new([Project(project)]);
        }

        if (cmd.Type == "LogGoalProgress")
        {
            f.Only("delta", "milestoneDay");
            var goal = await goals.FindAsync([workspace, id], ct);
            if (goal == null) return Missing;
            if (cmd.BaseVersion != goal.Version.ToString()) return Conflict("goal", id, goal.Version);
            if (goal.Source != "manual") throw new PlanInput("goal.finance_only");
            if (goal.ProjectId is Guid owner && await projects.AnyAsync(p =>
                p.WorkspaceId == workspace && p.Id == owner && p.State == "archived", ct))
                throw new PlanInput("project.archived");
            var amount = f.Counter("delta");
            if (amount <= 0 || amount > long.MaxValue - goal.ManualTotal) throw new PlanInput();
            var progress = new Progress(workspace, Guid.CreateVersion7(), id, goal.Version + 1,
                amount, f.Date("milestoneDay"), now);
            goal.Version++;
            goal.ManualTotal += amount;
            db.Add(progress);
            return new([Project(goal), Project(progress)]);
        }

        Guid? parent = f.Has("projectId") ? f.Id("projectId") : null;
        if (parent is Guid projectId)
        {
            var project = await projects.FindAsync([workspace, projectId], ct);
            if (project == null) return Missing;
            if (f.Counter("projectVersion") != project.Version) return Conflict("project", project.Id, project.Version);
            if (project.State == "archived") throw new PlanInput("project.archived");
        }
        else if (f.Has("projectVersion")) throw new PlanInput();

        if (cmd.Type == "SetTaskProject")
        {
            f.Only("projectId", "projectVersion", "unlink");
            if (parent == null ? !f.Flag("unlink") : f.Has("unlink")) throw new PlanInput();
            var task = await db.Set<PlanTask>().FindAsync([workspace, id], ct);
            if (task == null) return Missing;
            if (cmd.BaseVersion != task.Version.ToString()) return Conflict("task", id, task.Version);
            if (task.ProjectId is Guid old && await projects.AnyAsync(p =>
                p.WorkspaceId == workspace && p.Id == old && p.State == "archived", ct))
                throw new PlanInput("project.archived");
            task.ProjectId = parent;
            task.Version++;
            return new([Project(task)]);
        }

        f.Only("projectId", "projectVersion", "title", "source", "target", "unit", "dueOn");
        var existing = await goals.FindAsync([workspace, id], ct);
        if (existing != null) return Conflict("goal", id, existing.Version);
        var source = f.Text("source");
        var target = f.Counter("target");
        var unit = f.Text("unit", 32);
        if (cmd.BaseVersion != null || target < 1 || source is not ("manual" or "finance") ||
            source == "finance" && unit != "IRR") throw new PlanInput();
        var created = new PlanGoal(workspace, id, parent, f.Text("title", 240), source, target, unit, Day("dueOn"), now);
        goals.Add(created);
        return new([Project(created)]);
    }
}
