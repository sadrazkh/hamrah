using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Planning;

internal sealed partial class PlanningCommands
{
    private static Change Project(Block b) => Wire.Upsert("block", b.Id, b.Version, new
        { b.Title, b.StartAt, b.EndAt, b.TimeZone, b.Locked, b.Status, b.OccurrenceId });

    private static Change Project(Proposal p) => Wire.Upsert("proposal", p.Id, p.Version, new
        { calendarVersion = p.BaseCalendarVersion.ToString(), p.ConfirmedAt, p.CreatedAt });

    private static Change Project(ProposedMove m) => Wire.Upsert("proposed_move", m.Id, 1, new
        { m.ProposalId, m.BlockId, expectedVersion = m.ExpectedVersion.ToString(), m.ProposedStart, m.ProposedEnd });

    private async Task<Change[]> CalendarImage(Guid workspace, CancellationToken ct)
    {
        var blocks = await db.Set<Block>().AsNoTracking().Where(b => b.WorkspaceId == workspace)
            .OrderBy(b => b.StartAt).ThenBy(b => b.Id).ToArrayAsync(ct);
        var proposals = await db.Set<Proposal>().AsNoTracking().Where(p => p.WorkspaceId == workspace)
            .OrderBy(p => p.Id).ToArrayAsync(ct);
        var moves = await db.Set<ProposedMove>().AsNoTracking().Where(m => m.WorkspaceId == workspace)
            .OrderBy(m => m.Id).ToArrayAsync(ct);
        return [.. blocks.Select(Project), .. proposals.Select(Project), .. moves.Select(Project)];
    }

    private static bool Fits(Occurrence slot, DateTimeOffset end)
    {
        if (slot.PlannedTime is { } time)
            return end <= CivilSchedule.Instant(slot.PlannedDate, time, slot.TimeZone);
        var local = TimeZoneInfo.ConvertTime(end.AddTicks(-1), CivilSchedule.Zone(slot.TimeZone ?? "Asia/Tehran"));
        return DateOnly.FromDateTime(local.DateTime) <= slot.PlannedDate;
    }

    private async Task<Effect> ChangeBlock(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        var block = await db.Set<Block>().FindAsync([workspace, cmd.EntityId], ct);
        if (cmd.Type == "CreateBlock")
        {
            f.Only("title","startAt","endAt","timeZone","locked","occurrenceId","occurrenceVersion");
            if (block != null) return Conflict("block", block.Id, block.Version);
            if (cmd.BaseVersion != null || f.Has("occurrenceId") != f.Has("occurrenceVersion")) throw new PlanInput();
            var start = f.Instant("startAt");
            var end = f.Instant("endAt");
            if (end <= start) throw new PlanInput("block.range_invalid");
            Guid? link = null;
            if (f.Has("occurrenceId"))
            {
                link = f.Id("occurrenceId");
                var slot = await db.Set<Occurrence>().FindAsync([workspace, link.Value], ct);
                if (slot == null) return Missing;
                if (slot.Version != f.Counter("occurrenceVersion")) return Conflict("occurrence", slot.Id, slot.Version);
                if (slot.State != "open" || !Fits(slot, end)) return new([], "block.ineligible");
            }
            if (await db.Set<Block>().AnyAsync(b => b.WorkspaceId == workspace && b.Status == "active"
                && b.StartAt < end && b.EndAt > start, ct)) return new([], "block.overlap");
            block = new(workspace, cmd.EntityId, f.Text("title", 240), f.Zone() ?? throw new PlanInput(), link)
                { StartAt = start, EndAt = end, Locked = f.Has("locked") && f.Flag("locked") };
            db.Add(block);
        }
        else
        {
            if (block == null || block.Status != "active") return Missing;
            if (cmd.BaseVersion != block.Version.ToString()) return Conflict("block", block.Id, block.Version);
            if (cmd.Type == "CancelBlock")
            {
                f.Only();
                if (block.Locked) return new([], "block.locked");
                block.Status = "cancelled";
            }
            else
            {
                f.Only("locked");
                block.Locked = f.Flag("locked");
            }
            block.Version++;
        }
        return new([Project(block)]);
    }

    private async Task<Effect> Propose(Guid workspace, Command cmd, Fields f, CancellationToken ct)
    {
        var current = await db.Set<CalendarState>().SingleOrDefaultAsync(c => c.WorkspaceId == workspace, ct);
        if (current == null) return Missing;
        if (current.ScheduleVersion != f.Counter("calendarVersion"))
            return new([], "calendar.changed", new("calendar_state", current.Id, current.ScheduleVersion.ToString()));

        var proposal = await db.Set<Proposal>().FindAsync([workspace, cmd.EntityId], ct);
        var preview = cmd.Type == "ProposeMoves";
        ProposedMove[] moves;
        if (preview)
        {
            f.Only("calendarVersion","moves");
            if (cmd.BaseVersion != null) throw new PlanInput();
            if (proposal != null) return Conflict("proposal", proposal.Id, proposal.Version);
            proposal = new(workspace, cmd.EntityId, current.ScheduleVersion, clock.GetUtcNow());
            moves = f.Rows("moves").Select(row =>
            {
                row.Only("blockId","version","startAt","endAt");
                return new ProposedMove(workspace, Guid.CreateVersion7(), cmd.EntityId, row.Id("blockId"),
                    row.Counter("version"), row.Instant("startAt"), row.Instant("endAt"));
            }).ToArray();
        }
        else
        {
            f.Only("calendarVersion","targets");
            if (proposal == null) return Missing;
            if (proposal.Version.ToString() != cmd.BaseVersion || proposal.ConfirmedAt != null)
                return Conflict("proposal", proposal.Id, proposal.Version);
            if (proposal.BaseCalendarVersion != current.ScheduleVersion)
                return new([], "calendar.changed", new("calendar_state", current.Id, current.ScheduleVersion.ToString()));
            moves = await db.Set<ProposedMove>().Where(m => m.WorkspaceId == workspace && m.ProposalId == proposal.Id)
                .OrderBy(m => m.BlockId).ToArrayAsync(ct);
            var expected = moves.Select(m => (m.BlockId, m.ExpectedVersion)).ToHashSet();
            var targets = f.Rows("targets");
            if (targets.Length != expected.Count) return new([], "proposal.targets_changed");
            foreach (var target in targets)
            {
                target.Only("kind","id","version");
                if (target.Text("kind") != "block" || !expected.Remove((target.Id("id"), target.Counter("version"))))
                    return new([], "proposal.targets_changed");
            }
        }

        // Check the whole proposed layout, including swaps, before touching any tracked block.
        var ids = moves.Select(m => m.BlockId).Distinct().ToArray();
        if (ids.Length == 0 || ids.Length != moves.Length) return new([], "proposal.duplicate");
        var first = moves.Min(m => m.ProposedStart);
        var last = moves.Max(m => m.ProposedEnd);
        var relevant = await db.Set<Block>().Where(b => b.WorkspaceId == workspace && b.Status == "active" &&
            (ids.Contains(b.Id) || b.StartAt < last && b.EndAt > first)).ToDictionaryAsync(b => b.Id, ct);
        var intervals = relevant.Values.Where(b => !ids.Contains(b.Id)).Select(b => (b.StartAt, b.EndAt)).ToList();
        foreach (var move in moves)
        {
            if (!relevant.TryGetValue(move.BlockId, out var block)) return Missing;
            if (block.Version != move.ExpectedVersion) return Conflict("block", block.Id, block.Version);
            if (block.Locked) return new([], "block.locked");
            if (move.ProposedEnd - move.ProposedStart != block.EndAt - block.StartAt)
                return new([], "block.duration_changed");
            if (block.OccurrenceId is Guid id)
            {
                var slot = await db.Set<Occurrence>().FindAsync([workspace, id], ct);
                if (slot is not { State: "open" } || !Fits(slot, move.ProposedEnd))
                    return new([], "block.ineligible");
            }
            if (intervals.Any(i => i.StartAt < move.ProposedEnd && i.EndAt > move.ProposedStart))
                return new([], "block.overlap");
            intervals.Add((move.ProposedStart, move.ProposedEnd));
        }

        if (preview)
        {
            db.Add(proposal);
            db.AddRange(moves);
            return new([Project(proposal), .. moves.Select(Project)]);
        }
        proposal.ConfirmedAt = clock.GetUtcNow();
        proposal.Version++;
        var changes = new List<Change> { Project(proposal) };
        foreach (var move in moves)
        {
            var block = relevant[move.BlockId];
            block.StartAt = move.ProposedStart;
            block.EndAt = move.ProposedEnd;
            block.Version++;
            changes.Add(Project(block));
        }
        return new([.. changes]);
    }
}
