using Microsoft.EntityFrameworkCore;

namespace Hamrah.Sync;

public interface ISyncErasure
{
    Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct);
    Task<bool> IsEmpty(Guid workspace, CancellationToken ct);
}

internal sealed class SyncErasure(SyncDb db) : ISyncErasure
{
    public async Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Erasure requires the shared closure transaction.");

        if (!await db.Database.SqlQuery<bool>(
                $"SELECT access.permit_erasure({owner}, {cycle}, {workspace}) AS \"Value\"").SingleAsync(ct))
            throw new InvalidOperationException("Workspace erasure was not authorized.");

        await Rows<Payload>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Batch>(workspace).ExecuteDeleteAsync(ct);
        await Rows<History>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Receipt>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Ticket>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Cursor>(workspace).ExecuteDeleteAsync(ct);
        await Rows<Head>(workspace).ExecuteDeleteAsync(ct);
    }

    public async Task<bool> IsEmpty(Guid workspace, CancellationToken ct) =>
        !await Rows<Payload>(workspace).AnyAsync(ct) &&
        !await Rows<Batch>(workspace).AnyAsync(ct) &&
        !await Rows<History>(workspace).AnyAsync(ct) &&
        !await Rows<Receipt>(workspace).AnyAsync(ct) &&
        !await Rows<Ticket>(workspace).AnyAsync(ct) &&
        !await Rows<Cursor>(workspace).AnyAsync(ct) &&
        !await Rows<Head>(workspace).AnyAsync(ct);

    private IQueryable<T> Rows<T>(Guid workspace) where T : class =>
        db.Set<T>().IgnoreQueryFilters().Where(row => EF.Property<Guid>(row, "WorkspaceId") == workspace);
}
