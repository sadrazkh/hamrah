using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Finance;

public static class Registration
{
    public static void AddFinance(this IServiceCollection services)
    {
        services.Register<FinanceDb>("finance");
        services.AddScoped<IFinanceErasure, FinanceErasure>();
        services.AddScoped<IFinance, Ledger>();
    }
}

internal sealed record DueSlot(Guid WorkspaceId, Guid Id, Guid PlanId, string Kind, string Title,
    long AmountIrr, DateOnly DueDay, int Number, int Total)
{
    public long Version { get; set; } = 1;
    public Guid? PaymentId { get; set; }
    public bool Cancelled { get; set; }
    public DateOnly? OriginalDay { get; set; }
    public DateOnly DueDay { get; set; } = DueDay;
}

internal sealed record Account(Guid WorkspaceId, Guid Id, string Name, string Class, string Kind,
    string Currency, DateTimeOffset CreatedAt);
internal sealed record Category(Guid WorkspaceId, Guid Id, Guid AccountId, string Title, DateTimeOffset CreatedAt);
internal sealed record Policy(Guid WorkspaceId, Guid Id, Guid AccountId, DateTimeOffset CreatedAt)
{
    public string OpeningState { get; set; } = "unknown";
    public DateOnly? OpeningDate { get; set; }
    public Guid? OpeningEntryId { get; set; }
    public string UnknownPolicy { get; set; } = "warn";
    public string NegativePolicy { get; set; } = "warn";
    public long Version { get; set; } = 1;
}
internal sealed record Entry(Guid WorkspaceId, Guid Id, Guid OperationId, int Ordinal, string Kind,
    DateTimeOffset OccurredAt, string TimeZone, DateOnly BusinessDate, string? Description,
    Guid? ReversesId, Guid? ReplacesId, Guid? RootEntryId, long? ChainVersion, DateTimeOffset CreatedAt, bool Sealed);
internal sealed record Posting(Guid WorkspaceId, Guid Id, Guid EntryId, Guid AccountId, int LineNo,
    string Side, long AmountIrr, DateTimeOffset CreatedAt);

internal sealed partial class FinanceDb(DbContextOptions<FinanceDb> options) : DbContext(options), IParticipant
{
    public DbContext Context => this;
    public int Order => 16;
    public DbSet<DueSlot> Dues => Set<DueSlot>();
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<Policy> Policies => Set<Policy>();
    public DbSet<Category> Categories => Set<Category>();
    public DbSet<Entry> Entries => Set<Entry>();
    public DbSet<Posting> Postings => Set<Posting>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        builder.HasDefaultSchema("finance");
        ConfigureObligations(builder);
        var due = builder.Entity<DueSlot>();
        due.ToTable("due_slot", t => t.HasCheckConstraint("due_valid", """
            kind IN ('check','installment','rent') AND (kind <> 'check' OR total = 1)
            AND amount_irr > 0 AND number BETWEEN 1 AND total AND total BETWEEN 1 AND 120
            AND length(title) BETWEEN 1 AND 100 AND NOT (cancelled AND payment_id IS NOT NULL)
            AND ((original_day IS NULL AND version = CASE WHEN cancelled OR payment_id IS NOT NULL THEN 2 ELSE 1 END)
                OR (original_day IS NOT NULL AND original_day < due_day
                    AND version >= CASE WHEN cancelled OR payment_id IS NOT NULL THEN 3 ELSE 2 END))
            """));
        due.HasKey(x => new { x.WorkspaceId, x.Id });
        due.HasIndex(x => new { x.WorkspaceId, x.PlanId, x.Number }).IsUnique();
        due.HasIndex(x => new { x.WorkspaceId, x.DueDay });
        due.Property(x => x.Version).IsConcurrencyToken();
        due.HasOne<Entry>().WithOne().HasForeignKey<DueSlot>(x => new { x.WorkspaceId, x.PaymentId });
        var account = builder.Entity<Account>();
        account.ToTable("ledger_account", t => t.HasCheckConstraint("account_type", """
            currency = 'IRR' AND length(name) BETWEEN 1 AND 120 AND
            ((class = 'asset' AND kind IN ('bank','cash','receivable')) OR
            (class = 'liability' AND kind = 'payable') OR (class IN ('expense','income') AND kind = 'category') OR
            (class = 'equity' AND kind = 'opening'))
            """));
        account.HasKey(x => new { x.WorkspaceId, x.Id });
        account.HasIndex(x => x.WorkspaceId).IsUnique().HasFilter("kind='opening'");
        var category = builder.Entity<Category>();
        category.ToTable("category");
        category.HasKey(x => new { x.WorkspaceId, x.Id });
        category.HasOne<Account>().WithOne().HasForeignKey<Category>(x => new { x.WorkspaceId, x.AccountId });

        var policy = builder.Entity<Policy>();
        policy.ToTable("balance_policy", t => t.HasCheckConstraint("valid_policy", """
            version > 0 AND unknown_policy IN ('allow','warn','block') AND negative_policy IN ('allow','warn','block')
            AND ((opening_state='unknown' AND opening_date IS NULL AND opening_entry_id IS NULL) OR
                 (opening_state='zero' AND opening_date IS NOT NULL AND opening_entry_id IS NULL) OR
                 (opening_state='posted' AND opening_date IS NOT NULL AND opening_entry_id IS NOT NULL))
            """));
        policy.HasKey(x => new { x.WorkspaceId, x.Id });
        policy.Property(x => x.Version).IsConcurrencyToken();
        policy.HasOne<Account>().WithOne().HasForeignKey<Policy>(x => new { x.WorkspaceId, x.AccountId });
        policy.HasOne<Entry>().WithOne().HasForeignKey<Policy>(x => new { x.WorkspaceId, x.OpeningEntryId });

        var entry = builder.Entity<Entry>();
        entry.ToTable("entry", t => t.HasCheckConstraint("entry_shape", """
            (kind = 'reversal' AND ordinal = 1 AND reverses_id IS NOT NULL AND root_entry_id IS NULL
              AND replaces_id IS NULL AND chain_version IS NULL) OR
            (kind IN ('opening','expense','income','transfer','lend','collect','borrow','repay')
              AND reverses_id IS NULL AND root_entry_id IS NOT NULL AND chain_version IS NOT NULL AND
              ((ordinal = 1 AND replaces_id IS NULL AND root_entry_id = id AND chain_version = 1) OR
               (ordinal = 2 AND replaces_id IS NOT NULL AND root_entry_id <> id AND chain_version > 1)))
            """));
        entry.HasKey(x => new { x.WorkspaceId, x.Id });
        entry.HasIndex(x => new { x.WorkspaceId, x.OperationId, x.Ordinal }).IsUnique();
        entry.HasIndex(x => new { x.WorkspaceId, x.RootEntryId, x.ChainVersion }).IsUnique();
        entry.HasIndex(x => new { x.WorkspaceId, x.BusinessDate, x.OccurredAt, x.Id })
            .IsDescending(false, true, true, true);
        entry.HasOne<Entry>().WithOne().HasForeignKey<Entry>(x => new { x.WorkspaceId, x.ReversesId });
        entry.HasOne<Entry>().WithOne().HasForeignKey<Entry>(x => new { x.WorkspaceId, x.ReplacesId });
        entry.HasOne<Entry>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.RootEntryId });

        var saving = builder.Entity<SavingGoal>();
        saving.ToTable("saving_goal", t => t.HasCheckConstraint("positive_target", "target_irr > 0 AND version > 0"));
        saving.HasKey(x => new { x.WorkspaceId, x.Id });
        saving.HasOne<Account>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.AccountId });
        saving.Property(x => x.Version).IsConcurrencyToken();

        var allocation = builder.Entity<SavingAllocation>();
        allocation.ToTable("saving_allocation", t => t.HasCheckConstraint("signed_allocation", "amount_irr <> 0"));
        allocation.HasKey(x => new { x.WorkspaceId, x.Id });
        allocation.HasOne<SavingGoal>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.SavingId });
        allocation.HasOne<Posting>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.PostingId });
        allocation.HasIndex(x => new { x.WorkspaceId, x.PostingId, x.SavingId }).IsUnique();

        var line = builder.Entity<Posting>();
        line.ToTable("posting", t => t.HasCheckConstraint("positive_irr",
            "amount_irr > 0 AND line_no > 0 AND side IN ('debit','credit')"));
        line.HasKey(x => new { x.WorkspaceId, x.Id });
        line.HasIndex(x => new { x.WorkspaceId, x.EntryId, x.LineNo }).IsUnique();
        line.HasIndex(x => new { x.WorkspaceId, x.AccountId, x.EntryId });
        line.HasOne<Entry>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.EntryId });
        line.HasOne<Account>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.AccountId });

        foreach (var type in builder.Model.GetEntityTypes())
            foreach (var key in type.GetForeignKeys()) key.DeleteBehavior = DeleteBehavior.Restrict;
        builder.UseColumnNames();
    }
}
