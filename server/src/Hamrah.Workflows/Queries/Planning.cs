using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class RegisteredReads
{
    private static JsonElement Value(Change row) => row.Value ?? throw new InvalidOperationException("Missing snapshot value.");

    private static string? Field(JsonElement value, string key) =>
        value.TryGetProperty(key, out var property) ? property.GetString() : null;

    private static object Tasks(Change[] rows, DateOnly day, Paging paging)
    {
        var date = day.ToString("yyyy-MM-dd", Culture);
        var titles = rows.Where(r => r.Kind == "task").ToDictionary(r => r.Id, r => Field(Value(r), "title"));
        var tasks = rows.Where(r => r.Kind == "occurrence" && Field(Value(r), "plannedDate") == date)
            .Select(r =>
            {
                var slot = Value(r);
                return new
                {
                    occurrenceId = r.Id, title = titles[slot.GetProperty("taskId").GetGuid()], r.Version,
                    state = Field(slot, "state"), plannedDate = date, plannedTime = Field(slot, "plannedTime"),
                    timeZone = Field(slot, "timeZone")
                };
            })
            .OrderBy(r => r.plannedTime == null).ThenBy(r => r.plannedTime, StringComparer.Ordinal)
            .ThenBy(r => r.occurrenceId);
        return paging.Page(tasks, x => x.occurrenceId);
    }

    private static object? Schedule(Change[] rows, Guid id, object snapshot)
    {
        var proposal = rows.SingleOrDefault(r => r.Kind == "proposal" && r.Id == id);
        if (proposal == null) return null;
        var moves = rows.Where(r => r.Kind == "proposed_move").Select(Value)
            .Where(m => m.GetProperty("proposalId").GetGuid() == id)
            .Select(m => new
            {
                targetId = m.GetProperty("blockId").GetGuid(), expectedVersion = Field(m, "expectedVersion"),
                startsAt = Field(m, "proposedStart"), endsAt = Field(m, "proposedEnd"), action = "move"
            }).ToArray();
        return new { snapshot, id, proposal.Version, calendarVersion = Field(Value(proposal), "calendarVersion"),
            unplacedMinutes = 0, moves };
    }
}
