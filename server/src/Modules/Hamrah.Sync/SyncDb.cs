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
        services.AddScoped<ISyncCommands, SyncCommands>();
    }
}

internal sealed record Head(Guid WorkspaceId, Guid Id, Guid Epoch, long Revision, long MinRevision, DateTimeOffset CreatedAt);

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
        builder.UseColumnNames();
    }
}

internal sealed class SyncCommands(SyncDb db) : ISyncCommands
{
    public void Start(NewWorkspace space, Guid epoch) =>
        db.Add(new Head(space.Id, Guid.CreateVersion7(), epoch, 0, 0, space.CreatedAt));
}
