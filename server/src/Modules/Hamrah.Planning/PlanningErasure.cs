using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

public interface IPlanningErasure
{
    Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct);
    Task<bool> IsEmpty(Guid workspace, CancellationToken ct);
}

internal sealed class PlanningErasure(PlanningDb db) : IPlanningErasure
{
    public async Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Erasure requires the shared closure transaction.");

        if (!await db.Database.SqlQuery<bool>(
                $"SELECT access.permit_erasure({owner}, {cycle}, {workspace}) AS \"Value\"").SingleAsync(ct))
            throw new InvalidOperationException("Workspace erasure was not authorized.");

        await Rows<ProposedMove>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Proposal>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Block>(workspace).ExecuteDeleteAsync(ct);
        await Rows<CalendarState>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Reminder>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Occurrence>(workspace).ExecuteDeleteAsync(ct);
        await Rows<PlanTask>(workspace).ExecuteDeleteAsync(ct);
        await Rows<TrashedTask>(workspace).ExecuteDeleteAsync(ct);
        await Rows<PrivateNote>(workspace).ExecuteDeleteAsync(ct);
        await Rows<HabitLog>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Habit>(workspace).ExecuteDeleteAsync(ct);
        await Rows<FocusSession>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Recurrence>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Progress>(workspace).ExecuteDeleteAsync(ct);
        await Rows<PlanGoal>(workspace).ExecuteDeleteAsync(ct);
        await Rows<PlanProject>(workspace).ExecuteDeleteAsync(ct);
    }

    public async Task<bool> IsEmpty(Guid workspace, CancellationToken ct) =>
        !await Rows<ProposedMove>(workspace).AnyAsync(ct) &&
        !await Rows<Proposal>(workspace).AnyAsync(ct) &&
        !await Rows<Block>(workspace).AnyAsync(ct) &&
        !await Rows<CalendarState>(workspace).AnyAsync(ct) &&
        !await Rows<Reminder>(workspace).AnyAsync(ct) &&
        !await Rows<Occurrence>(workspace).AnyAsync(ct) &&
        !await Rows<PlanTask>(workspace).AnyAsync(ct) &&
        !await Rows<TrashedTask>(workspace).AnyAsync(ct) &&
        !await Rows<PrivateNote>(workspace).AnyAsync(ct) &&
        !await Rows<HabitLog>(workspace).AnyAsync(ct) &&
        !await Rows<Habit>(workspace).AnyAsync(ct) &&
        !await Rows<FocusSession>(workspace).AnyAsync(ct) &&
        !await Rows<Recurrence>(workspace).AnyAsync(ct) &&
        !await Rows<Progress>(workspace).AnyAsync(ct) &&
        !await Rows<PlanGoal>(workspace).AnyAsync(ct) &&
        !await Rows<PlanProject>(workspace).AnyAsync(ct);

    private IQueryable<T> Rows<T>(Guid workspace) where T : class =>
        db.Set<T>().IgnoreQueryFilters().Where(row => EF.Property<Guid>(row, "WorkspaceId") == workspace);
}
