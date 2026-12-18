using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed record Block(Guid WorkspaceId, Guid Id, string Title, string TimeZone, Guid? OccurrenceId)
{
    public DateTimeOffset StartAt { get; set; }
    public DateTimeOffset EndAt { get; set; }
    public bool Locked { get; set; }
    public string Status { get; set; } = "active";
    public long Version { get; set; } = 1;
}

internal sealed record Proposal(Guid WorkspaceId, Guid Id, long BaseCalendarVersion, DateTimeOffset CreatedAt)
{
    public DateTimeOffset? ConfirmedAt { get; set; }
    public long Version { get; set; } = 1;
}

internal sealed record ProposedMove(Guid WorkspaceId, Guid Id, Guid ProposalId, Guid BlockId, long ExpectedVersion,
    DateTimeOffset ProposedStart, DateTimeOffset ProposedEnd);

internal static class CalendarModels
{
    internal static void Map(ModelBuilder builder)
    {
        var block = builder.Entity<Block>();
        block.ToTable("calendar_block", t => t.HasCheckConstraint("block_range",
            "end_at > start_at AND version > 0 AND status IN ('active','cancelled')"));
        block.HasKey(x => new { x.WorkspaceId, x.Id });
        block.HasOne<Occurrence>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.OccurrenceId })
            .OnDelete(DeleteBehavior.Restrict);
        block.HasIndex(x => new { x.WorkspaceId, x.StartAt, x.EndAt }).HasFilter("status='active'");
        block.Property(x => x.Version).IsConcurrencyToken();

        var proposal = builder.Entity<Proposal>();
        proposal.ToTable("proposal", t => t.HasCheckConstraint("proposal_version",
            "base_calendar_version > 0 AND version > 0"));
        proposal.HasKey(x => new { x.WorkspaceId, x.Id });
        proposal.Property(x => x.Version).IsConcurrencyToken();

        var move = builder.Entity<ProposedMove>();
        move.ToTable("proposed_move", t => t.HasCheckConstraint("move_range",
            "proposed_end > proposed_start AND expected_version > 0"));
        move.HasKey(x => new { x.WorkspaceId, x.Id });
        move.HasIndex(x => new { x.WorkspaceId, x.ProposalId, x.BlockId }).IsUnique();
        move.HasOne<Proposal>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.ProposalId })
            .OnDelete(DeleteBehavior.Restrict);
        move.HasOne<Block>().WithMany().HasForeignKey(x => new { x.WorkspaceId, x.BlockId })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
