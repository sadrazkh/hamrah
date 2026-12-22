using Microsoft.EntityFrameworkCore;

namespace Hamrah.Assistant;

public interface IAssistantErasure
{
    Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct);
    Task<bool> IsEmpty(Guid workspace, CancellationToken ct);
}

internal sealed class AssistantErasure(AssistantDb db) : IAssistantErasure
{
    public async Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Erasure requires the shared closure transaction.");

        if (!await db.Database.SqlQuery<bool>(
                $"SELECT access.permit_erasure({owner}, {cycle}, {workspace}) AS \"Value\"").SingleAsync(ct))
            throw new InvalidOperationException("Workspace erasure was not authorized.");

        await Rows<Consumption>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Item>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Capture>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Conversation>(workspace).ExecuteDeleteAsync(ct);
    }

    public async Task<bool> IsEmpty(Guid workspace, CancellationToken ct) =>
        !await Rows<Consumption>(workspace).AnyAsync(ct) &&
        !await Rows<Item>(workspace).AnyAsync(ct) &&
        !await Rows<Capture>(workspace).AnyAsync(ct) &&
        !await Rows<Conversation>(workspace).AnyAsync(ct);

    private IQueryable<T> Rows<T>(Guid workspace) where T : class =>
        db.Set<T>().IgnoreQueryFilters().Where(row => EF.Property<Guid>(row, "WorkspaceId") == workspace);
}
