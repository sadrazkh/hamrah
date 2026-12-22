using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Access;

// Recovery-only data. Neither endpoint DTOs nor proof material belong in this record.
public sealed record ClosureRecord(int Version, long Sequence, Guid OperationId, Guid PrincipalId,
    Guid? CycleId, string Event, DateTimeOffset OccurredAtUtc, long RevocationEpoch, Guid? SessionIdIfScoped);

public interface IClosureJournal
{
    ClosureRecord? Latest(Guid principal);
    void Append(ClosureRecord record);
}

// Single-writer fixture. No configuration binding or production registration.
// The checkpoint path must be controlled independently of the primary recovery image.
public sealed class FileClosureJournal : IClosureJournal
{
    private readonly string ledger;
    private readonly string checkpoint;
    private readonly byte[] key;
    private readonly object gate = new();
    private sealed record Envelope(ClosureRecord Record, string Tag);

    public FileClosureJournal(string ledgerPath, string checkpointPath, byte[] authenticationKey)
    {
        ledger = Path.GetFullPath(ledgerPath);
        checkpoint = Path.GetFullPath(checkpointPath);
        if (ledger.Equals(checkpoint, StringComparison.OrdinalIgnoreCase) || authenticationKey.Length < 32)
            throw new ArgumentException("Separate evidence paths and a fixture key are required.");
        key = authenticationKey.ToArray();
    }

    private string Tag(string content) => Convert.ToHexString(
        HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(content)));

    private static void Write(string file, string value, FileMode mode)
    {
        using var output = new FileStream(file, mode, FileAccess.Write, FileShare.None);
        output.Write(Encoding.UTF8.GetBytes(value));
        output.Flush(flushToDisk: true);
    }

    // Only bootstrap an explicitly new, empty fixture. Reads never recreate missing evidence.
    public void InitializeEmpty()
    {
        lock (gate)
        {
            Write(ledger, "", FileMode.CreateNew);
            Write(checkpoint, Tag("genesis"), FileMode.CreateNew);
        }
    }

    private static ApiFault Quarantine => new(503, "closure.quarantine");

    private (List<ClosureRecord> Rows, string Head) Verified()
    {
        var head = Tag("genesis");
        var rows = new List<ClosureRecord>();
        var trusted = File.ReadAllText(checkpoint);
        foreach (var line in File.ReadLines(ledger))
        {
            var entry = JsonSerializer.Deserialize<Envelope>(line, Wire.Options) ?? throw Quarantine;
            var expected = Tag(head + JsonSerializer.Serialize(entry.Record, Wire.Options));
            if (entry.Record.Sequence != rows.Count + 1 || entry.Record.Version != 1 ||
                entry.Tag != expected || JsonSerializer.Serialize(entry, Wire.Options) != line) throw Quarantine;
            rows.Add(entry.Record);
            head = expected;
        }
        if (head != trusted) throw Quarantine;
        return (rows, head);
    }

    public ClosureRecord? Latest(Guid principal)
    {
        lock (gate) return Verified().Rows.LastOrDefault(r => r.PrincipalId == principal);
    }

    public void Append(ClosureRecord record)
    {
        lock (gate)
        {
            var (rows, head) = Verified();
            if (record.Version != 1 || record.Sequence != 0 || record.PrincipalId == default ||
                record.OperationId == default || record.OccurredAtUtc.Offset != TimeSpan.Zero) throw Quarantine;
            var preparing = record.Event.StartsWith("prepare.", StringComparison.Ordinal);
            var prior = rows.SingleOrDefault(r => r.OperationId == record.OperationId &&
                r.Event.StartsWith("prepare.", StringComparison.Ordinal) == preparing);
            if (prior != null)
            {
                if (prior with { Sequence = 0 } != record) throw Quarantine;
                return;
            }
            var last = rows.LastOrDefault(r => r.PrincipalId == record.PrincipalId);
            if (preparing)
            {
                if (last?.Event == "purge" || last?.Event.StartsWith("prepare.", StringComparison.Ordinal) == true ||
                    record.RevocationEpoch != (last?.RevocationEpoch ?? 0) + 1 ||
                    !(record.Event switch
                    {
                        "prepare.close" => record.CycleId != null && last?.Event != "close",
                        "prepare.purge" => last?.Event == "close" && last.CycleId == record.CycleId &&
                            record.OccurredAtUtc >= last.OccurredAtUtc.AddDays(30),
                        "prepare.cancel" => last?.Event == "close" && last.CycleId == record.CycleId,
                        "prepare.revoke" => record.CycleId == null && last?.Event != "close",
                        _ => false
                    })) throw Quarantine;
            }
            else if (last == null || last with { Sequence = 0 } != record with { Event = "prepare." + record.Event })
                throw Quarantine;

            var next = record with { Sequence = rows.Count + 1L };
            var tag = Tag(head + JsonSerializer.Serialize(next, Wire.Options));
            Write(ledger, JsonSerializer.Serialize(new Envelope(next, tag), Wire.Options) + "\n", FileMode.Append);
            var temp = checkpoint + "." + Guid.NewGuid().ToString("N");
            Write(temp, tag, FileMode.CreateNew);
            File.Move(temp, checkpoint, overwrite: true);
        }
    }
}
