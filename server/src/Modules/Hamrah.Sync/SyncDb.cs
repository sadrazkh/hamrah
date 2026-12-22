using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Sync;

public static class Registration
{
    public static void AddSync(this IServiceCollection services)
    {
        services.Register<SyncDb>("sync");
        services.AddDataProtection();
        services.AddScoped<ISyncErasure, SyncErasure>();
        services.AddScoped<IStream, ChangeStream>();
        services.AddScoped<ISyncCommands, SyncCommands>();
    }
}

internal sealed record History(Guid WorkspaceId, Guid Id, Guid OperationId, string TargetKind, Guid TargetId,
    DateTimeOffset OccurredAt);

internal sealed record Head(Guid WorkspaceId, Guid Id, Guid Epoch, long Revision, long MinRevision, DateTimeOffset CreatedAt);

internal sealed record Receipt(Guid WorkspaceId, Guid Id, Guid OperationId, Guid MemberId, string Digest,
    string Result, DateTimeOffset CreatedAt)
{
    public string? ReviewDigest { get; init; }
}
internal sealed record Batch(Guid WorkspaceId, Guid Id, Guid ReceiptId, Guid Epoch, long Revision,
    int ChangeCount, DateTimeOffset CreatedAt);
internal sealed record Payload(Guid WorkspaceId, Guid Id, Guid BatchId, int Position,
    string TargetKind, Guid TargetId, long TargetVersion, string? Value)
{
    public string Action { get; init; } = "upsert";
}
internal sealed record Ticket(Guid WorkspaceId, Guid Id, Guid MemberId, Guid Epoch, long Revision,
    string Records, DateTimeOffset ExpiresAt);
internal sealed record Cursor(Guid WorkspaceId, Guid Id, Guid MemberId, Guid DeviceId, Guid Epoch)
{
    public long LastApplied { get; set; }
    public DateTimeOffset AcknowledgedAt { get; set; }
}

internal sealed class SyncDb(DbContextOptions<SyncDb> options) : DbContext(options), IParticipant
{
    public DbContext Context => this;
    public int Order => 20;

    protected override void OnModelCreating(ModelBuilder builder)
    {
        var head = builder.Entity<Head>();
        head.ToTable("sync_head", "sync", t => t.HasCheckConstraint("revisions_valid",
            "min_revision >= 0 AND revision >= min_revision"));
        head.HasKey(h => new { h.WorkspaceId, h.Id });
        head.HasIndex(h => h.WorkspaceId).IsUnique();
        var receipt = builder.Entity<Receipt>();
        receipt.ToTable("receipt", "sync");
        receipt.HasKey(r => new { r.WorkspaceId, r.Id });
        receipt.HasIndex(r => new { r.WorkspaceId, r.OperationId }).IsUnique();
        receipt.HasIndex(r => new { r.WorkspaceId, r.MemberId, r.ReviewDigest }).HasFilter("review_digest IS NOT NULL");
        receipt.Property(r => r.Result).HasColumnType("jsonb");
        receipt.HasOne<Head>().WithMany().HasForeignKey(r => r.WorkspaceId).HasPrincipalKey(h => h.WorkspaceId)
            .OnDelete(DeleteBehavior.Restrict);
        var batch = builder.Entity<Batch>();
        batch.ToTable("change_batch", "sync", t => t.HasCheckConstraint("positive_revision",
            "revision > 0 AND change_count > 0"));
        batch.HasKey(b => new { b.WorkspaceId, b.Id });
        batch.HasIndex(b => new { b.WorkspaceId, b.Epoch, b.Revision }).IsUnique();
        batch.HasOne<Receipt>().WithOne().HasForeignKey<Batch>(b => new { b.WorkspaceId, b.ReceiptId })
            .OnDelete(DeleteBehavior.Restrict);
        var payload = builder.Entity<Payload>();
        payload.ToTable("change_payload", "sync", t => t.HasCheckConstraint("change_value",
            "(action='upsert' AND value IS NOT NULL) OR (action='delete' AND value IS NULL)"));
        payload.Property(p => p.Action).HasDefaultValue("upsert");
        payload.HasIndex(p => new { p.WorkspaceId, p.TargetKind, p.TargetId });
        payload.HasKey(p => new { p.WorkspaceId, p.Id });
        payload.HasIndex(p => new { p.WorkspaceId, p.BatchId, p.Position }).IsUnique();
        payload.Property(p => p.Value).HasColumnType("jsonb");
        payload.HasOne<Batch>().WithMany().HasForeignKey(p => new { p.WorkspaceId, p.BatchId });
        var ticket = builder.Entity<Ticket>();
        ticket.ToTable("snapshot_ticket", "sync");
        ticket.HasKey(t => new { t.WorkspaceId, t.Id });
        ticket.HasIndex(t => t.ExpiresAt);
        ticket.Property(t => t.Records).HasColumnType("jsonb");
        var cursor = builder.Entity<Cursor>();
        cursor.ToTable("device_cursor", "sync");
        cursor.HasKey(c => new { c.WorkspaceId, c.Id });
        cursor.HasIndex(c => new { c.WorkspaceId, c.MemberId, c.DeviceId, c.Epoch }).IsUnique();
        var history = builder.Entity<History>();
        history.ToTable("action_history", "sync");
        history.HasKey(h => new { h.WorkspaceId, h.Id });
        history.HasIndex(h => new { h.WorkspaceId, h.OperationId, h.TargetKind, h.TargetId }).IsUnique();
        history.HasOne<Head>().WithMany().HasForeignKey(h => h.WorkspaceId).HasPrincipalKey(h => h.WorkspaceId)
            .OnDelete(DeleteBehavior.Restrict);
        builder.UseColumnNames();
    }
}

internal sealed class SyncCommands(SyncDb db) : ISyncCommands
{
    public void Start(NewWorkspace space, Guid epoch) =>
        db.Add(new Head(space.Id, Guid.CreateVersion7(), epoch, 0, 0, space.CreatedAt));
}
