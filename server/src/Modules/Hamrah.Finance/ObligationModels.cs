using Microsoft.EntityFrameworkCore;

namespace Hamrah.Finance;

internal sealed record Obligation(Guid WorkspaceId, Guid Id, Guid PrincipalAccountId, string Kind,
    string Title, long Amount)
{
    public long Outstanding { get; set; }
    public long Version { get; set; }
    public string State { get; set; } = "open";
}

internal sealed record Allocation(Guid WorkspaceId, Guid Id, Guid ObligationId, long Version, Guid EntryId,
    Guid AccountId, string Action, string Method, long Amount, long Fee, long Interest, Guid? ReversesId);

internal sealed partial class FinanceDb
{
    private static void ConfigureObligations(ModelBuilder builder)
    {
        var obligation = builder.Entity<Obligation>();
        obligation.ToTable("obligation", t => t.HasCheckConstraint("obligation_valid",
            "version > 0 AND kind IN ('receivable','borrowing') AND amount > 0 AND outstanding BETWEEN 0 AND amount " +
            "AND ((state='open' AND outstanding>0) OR (state IN ('settled','cancelled') AND outstanding=0))"));
        obligation.HasKey(o => new { o.WorkspaceId, o.Id });
        obligation.Property(o => o.Version).IsConcurrencyToken();
        obligation.HasOne<Account>().WithOne().HasForeignKey<Obligation>(o => new { o.WorkspaceId, o.PrincipalAccountId });
        var history = builder.Entity<Allocation>();
        history.ToTable("obligation_allocation", t => t.HasCheckConstraint("allocation_valid",
            "version > 0 AND amount > 0 AND fee >= 0 AND interest >= 0 AND method IN ('cash','clearedCheck') " +
            "AND ((action='reversal' AND reverses_id IS NOT NULL) OR " +
            "(action IN ('lend','borrow','collect','repay') AND reverses_id IS NULL))"));
        history.HasKey(a => new { a.WorkspaceId, a.Id });
        history.HasIndex(a => new { a.WorkspaceId, a.ObligationId, a.Version }).IsUnique();
        history.HasOne<Obligation>().WithMany().HasForeignKey(a => new { a.WorkspaceId, a.ObligationId });
        history.HasOne<Account>().WithMany().HasForeignKey(a => new { a.WorkspaceId, a.AccountId });
        history.HasOne<Entry>().WithOne().HasForeignKey<Allocation>(a => new { a.WorkspaceId, a.EntryId });
        history.HasOne<Entry>().WithOne().HasForeignKey<Allocation>(a => new { a.WorkspaceId, a.ReversesId });
    }
}
