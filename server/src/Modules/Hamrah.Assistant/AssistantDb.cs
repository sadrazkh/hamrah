using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Assistant;

public static class Registration
{
    public static void AddAssistant(this IServiceCollection services)
    {
        services.Register<AssistantDb>("assistant");
        services.AddScoped<IAssistantErasure, AssistantErasure>();
        services.AddScoped<IAssistant, Drafts>();
        services.AddHttpClient<TextModel>(c =>
        {
            c.Timeout = TimeSpan.FromSeconds(8);
            c.MaxResponseContentBufferSize = 32768;
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        }).RemoveAllLoggers();
    }
}

internal sealed record Conversation(Guid WorkspaceId, Guid Id, string Channel, string Locale);
internal sealed record Capture(Guid WorkspaceId, Guid Id, Guid ConversationId, Guid ClientRef,
    DateTimeOffset CapturedAt, string TimeZone);
internal sealed record Item(Guid WorkspaceId, Guid Id, Guid CaptureId, int Position, string Intent)
{
    public string Payload { get; set; } = "{}";
    public string[] Missing { get; set; } = [];
    public string State { get; set; } = "incomplete";
    public long Version { get; set; } = 1;
}
internal sealed record Consumption(Guid WorkspaceId, Guid Id, Guid ItemId, long ApprovedVersion,
    Guid OperationId, string ResultKind, Guid ResultId, DateTimeOffset CreatedAt);

internal sealed class AssistantDb(DbContextOptions<AssistantDb> options) : DbContext(options), IParticipant
{
    public DbContext Context => this;
    public int Order => 18;

    protected override void OnModelCreating(ModelBuilder builder)
    {
        builder.HasDefaultSchema("assistant");
        var conversation = builder.Entity<Conversation>();
        conversation.ToTable("conversation");
        conversation.HasKey(c => new { c.WorkspaceId, c.Id });
        var capture = builder.Entity<Capture>();
        capture.ToTable("capture");
        capture.HasKey(c => new { c.WorkspaceId, c.Id });
        capture.HasIndex(c => new { c.WorkspaceId, c.ClientRef }).IsUnique();
        capture.HasOne<Conversation>().WithMany().HasForeignKey(c => new { c.WorkspaceId, c.ConversationId })
            .OnDelete(DeleteBehavior.Restrict);
        var item = builder.Entity<Item>();
        item.ToTable("draft_item", t => t.HasCheckConstraint("draft_shape", """
            version > 0 AND position > 0 AND intent IN ('RecordExpense','CreateTask')
            AND state IN ('incomplete','ready','used','dismissed','erased')
            AND (state <> 'ready' OR cardinality(missing) = 0)
            """));
        item.HasKey(i => new { i.WorkspaceId, i.Id });
        item.HasIndex(i => new { i.WorkspaceId, i.CaptureId, i.Position }).IsUnique();
        item.Property(i => i.Payload).HasColumnType("jsonb");
        item.Property(i => i.Version).IsConcurrencyToken();
        item.HasOne<Capture>().WithMany().HasForeignKey(i => new { i.WorkspaceId, i.CaptureId })
            .OnDelete(DeleteBehavior.Restrict);
        var use = builder.Entity<Consumption>();
        use.ToTable("draft_use", t => t.HasCheckConstraint("draft_effect",
            "approved_version > 0 AND result_kind IN ('entry','task')"));
        use.HasKey(u => new { u.WorkspaceId, u.Id });
        use.HasOne<Item>().WithOne().HasForeignKey<Consumption>(u => new { u.WorkspaceId, u.ItemId })
            .OnDelete(DeleteBehavior.Restrict);
        use.HasIndex(u => new { u.WorkspaceId, u.ResultKind, u.ResultId }).IsUnique();
        builder.UseColumnNames();
    }
}
