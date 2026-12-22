using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

public interface IFinanceErasure
{
    Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct);
    Task<bool> IsEmpty(Guid workspace, CancellationToken ct);
}

internal sealed class FinanceErasure(FinanceDb db) : IFinanceErasure
{
    public async Task Erase(Guid owner, Guid cycle, Guid workspace, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Erasure requires the shared closure transaction.");

        await db.Database.ExecuteSqlAsync(
            $"SELECT finance.erase_workspace({owner}, {cycle}, {workspace})", ct);
    }

    public async Task<bool> IsEmpty(Guid workspace, CancellationToken ct) =>
        !await Rows<SavingAllocation>(workspace).AnyAsync(ct) &&
        !await Rows<SavingGoal>(workspace).AnyAsync(ct) &&
        !await Rows<Allocation>(workspace).AnyAsync(ct) &&
        !await Rows<Obligation>(workspace).AnyAsync(ct) &&
        !await Rows<DueSlot>(workspace).AnyAsync(ct) &&
        !await Rows<Policy>(workspace).AnyAsync(ct) &&
        !await Rows<Category>(workspace).AnyAsync(ct) &&
        !await Rows<Posting>(workspace).AnyAsync(ct) &&
        !await Rows<Entry>(workspace).AnyAsync(ct) &&
        !await Rows<Account>(workspace).AnyAsync(ct);

    private IQueryable<T> Rows<T>(Guid workspace) where T : class =>
        db.Set<T>().IgnoreQueryFilters().Where(row => EF.Property<Guid>(row, "WorkspaceId") == workspace);
}
