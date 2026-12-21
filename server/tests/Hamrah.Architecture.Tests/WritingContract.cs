using System.Security.Cryptography;
using System.Text.Json;
using Hamrah.Contracts;
using Xunit;

namespace Hamrah.Architecture.Tests;

// P1.1 pre-migration oracle. No route, database, or credentials.
public class WritingContract
{
    private sealed record Step(Command? Command, string Expect, bool OtherWorkspace = false,
        bool Grant = true, int Seconds = 0, string[]? Bodies = null, bool[]? Checks = null);

    private sealed class Model
    {
        private readonly Dictionary<Guid, (string Digest, string Result)> receipts = [];
        private long version, boundary;
        private int? trashed;
        private bool retired;
        private Guid id;
        private readonly List<JsonElement> revisions = [];
        private readonly Dictionary<Guid, (long Version, bool Done)> items = [];
        private readonly List<(Guid Id, long Version, string Code)> audit = [];

        private void Retire()
        {
            retired = true;
            revisions.Clear();
            items.Clear();
            version++;
            audit.Add((id, version, "retired"));
        }

        public string Apply(Step step)
        {
            if (step.OtherWorkspace || !step.Grant) return "denied";
            if (!retired && step.Seconds - trashed >= 30 * 86400) Retire();
            if (step.Command is not { } c)
                return retired ? "gone" : trashed != null ? "trashed" : "visible";

            string digest = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(c)));
            if (receipts.TryGetValue(c.OperationId, out var saved))
                return digest == saved.Digest ? saved.Result : "operationMismatch";
            string result = Write(c, step.Seconds);
            audit.Add((c.EntityId, version, result));
            receipts.Add(c.OperationId, (digest, result));
            return result;
        }

        private string Write(Command c, int time)
        {
            if (retired) return "gone";
            var p = c.Payload;
            if (c.Type == "writing.create")
            {
                if (version != 0) return "stale";
                id = c.EntityId;
                revisions.Add(p.GetProperty("content"));
                foreach (var item in p.GetProperty("items").EnumerateArray())
                    items.Add(item.GetProperty("itemId").GetGuid(), (1, item.GetProperty("done").GetBoolean()));
                boundary = version = 1;
                return "created";
            }
            if (id != c.EntityId || !long.TryParse(c.BaseVersion, out var basis)
                || basis < boundary || basis > version) return "stale";
            if (trashed != null)
            {
                if (basis != version) return "stale";
                if (c.Type == "writing.purge")
                {
                    Retire();
                    return "purged";
                }
                if (c.Type != "writing.restore") return "stale";
                trashed = null;
                boundary = ++version;
                return "restored";
            }
            switch (c.Type)
            {
                case "writing.trash" when basis == version:
                    trashed = time;
                    version++;
                    return "trashed";
                case "writing.check":
                    var key = p.GetProperty("itemId").GetGuid();
                    if (!items.TryGetValue(key, out var item) ||
                        item.Version.ToString() != p.GetProperty("itemVersion").GetString()) return "stale";
                    items[key] = (item.Version + 1, p.GetProperty("done").GetBoolean());
                    version++;
                    return "checked";
                case "writing.edit":
                    var conflict = basis != version || revisions.Count > 1;
                    if (!conflict) revisions.Clear();
                    revisions.Add(p.GetProperty("content"));
                    version++;
                    return conflict ? "conflictSaved" : "edited";
                case "writing.resolve" when basis == version && revisions.Count > 1:
                    revisions.Clear();
                    revisions.Add(p.GetProperty("content"));
                    version++;
                    return "resolved";
                default: return "stale";
            }
        }

        public void Verify(Step step)
        {
            Assert.Equal(step.Expect, Apply(step));
            if (step.Bodies != null)
                Assert.Equal(step.Bodies, revisions.Select(r => r.GetProperty("body").GetString()));
            if (step.Checks != null)
                Assert.Equal(step.Checks, items.OrderBy(i => i.Key).Select(i => i.Value.Done));
            if (retired)
            {
                Assert.Empty(revisions);
                Assert.Empty(items);
            }
            Assert.All(audit, row => Assert.Matches("^[a-zA-Z]+$", row.Code));
        }
    }

    [Fact]
    public void ReplayPrivateWritingBeforeEnablingCapability()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root != null && !File.Exists(Path.Combine(root.FullName, "Hamrah.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        var path = Path.Combine(root.FullName, "..", "tests", "fixtures", "writing.json");
        using var file = JsonDocument.Parse(File.ReadAllBytes(path));
        var capability = file.RootElement.GetProperty("capability");
        Assert.Equal(1, capability.GetProperty("writingVersion").GetInt32());
        var commands = new HashSet<string>();
        foreach (var scenario in file.RootElement.GetProperty("scenarios").EnumerateArray())
        {
            var model = new Model();
            foreach (var node in scenario.GetProperty("steps").EnumerateArray())
            {
                var step = node.Deserialize<Step>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                if (step.Command != null) commands.Add(step.Command.Type);
                model.Verify(step);
            }
        }
        Assert.True(commands.SetEquals(capability.GetProperty("supportedCommands").Deserialize<string[]>()!));
    }
}
