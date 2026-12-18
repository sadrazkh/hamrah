using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private async Task<T> Stream<T>(Func<Replication, Task<T>> run)
    {
        await using var scope = root.CreateAsyncScope();
        return await run(scope.ServiceProvider.GetRequiredService<Replication>());
    }

    private static Command CreateTask() => new(Guid.CreateVersion7(), Guid.NewGuid(), "CreateTask", null,
        JsonSerializer.SerializeToElement(new { title = "Call", dueDate = "2027-01-01",
            dueTime = "10:30", timeZone = "Asia/Tehran" }));

    private async Task<(Credential Secret, Guid Space, Guid Epoch, string Cursor)> StartStream()
    {
        await Register();
        var login = await Login();
        var secret = new Credential("android", login.AccessToken);
        var space = Assert.Single(login.Actor.WorkspaceIds);
        var snapshot = JsonSerializer.SerializeToElement(await Stream(r => r.Snapshot(secret, space, null, default)),
            Wire.Options);
        Assert.Equal("0", snapshot.GetProperty("asOfRevision").GetString());
        return (secret, space, snapshot.GetProperty("epoch").GetGuid(), snapshot.GetProperty("finalCursor").GetString()!);
    }

    [Fact]
    public async Task ConcurrentDuplicateReplaysOriginalAndProtectsScope()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var cmd = CreateTask();
        Task<Outcome> Push(Command c) => Stream(r => r.Push(key, space, epoch, c, default));
        var results = await Task.WhenAll(Push(cmd), Push(cmd), Push(cmd));
        Assert.All(results, r => Assert.Equal("1", r.Revision));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM planning.task WHERE workspace_id=$1", space));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM sync.receipt WHERE workspace_id=$1", space));
        Assert.Equal("operation.reused", (await Push(cmd with { EntityId = Guid.NewGuid() })).Code);
        var other = await Login();
        var second = new Credential("android", other.AccessToken);
        Assert.Equal(403, (await Assert.ThrowsAsync<ApiFault>(() =>
            Stream(r => r.Changes(second, space, cursor, 10, default)))).Status);
        Assert.Equal(403, (await Assert.ThrowsAsync<ApiFault>(() =>
            Stream(r => r.Snapshot(key, Guid.NewGuid(), null, default)))).Status);
        var receipt = await Stream(r => r.Receipt(second, space, cmd.OperationId, default));
        Assert.Equal(results[0].ResultIds, receipt.ResultIds);
        await Sql("UPDATE access.workspace SET archived_at=now() WHERE id=$1", space);
        await Sql("UPDATE access.membership SET state='ended',ended_at=now() WHERE workspace_id=$1", space);
        await Assert.ThrowsAsync<ApiFault>(() => Push(cmd));
    }

    [Fact]
    public async Task FailedSyncFlushRollsBackPlanningAndHead()
    {
        var (key, space, epoch, _) = await StartStream();
        var cmd = CreateTask();
        await using var scope = root.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        await Assert.ThrowsAsync<DbUpdateException>(() =>
            sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
            {
                var (actor, member) = await sp.GetRequiredService<IAccounts>().Authorize(key, space, ct);
                var stream = sp.GetRequiredService<IStream>();
                var current = await stream.Open(space, member, actor.DeviceId, ct);
                var effect = await sp.GetRequiredService<IPlanning>().Apply(space, cmd, ct);
                stream.Append(current, cmd, effect);
                stream.Append(current, cmd, effect);
            }, default));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM planning.task WHERE workspace_id=$1", space));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.receipt WHERE workspace_id=$1", space));
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", space));
        Assert.Equal("1", (await Stream(r => r.Push(key, space, epoch, cmd, default))).Revision);
    }

    [Fact]
    public async Task CursorFloorEpochAndPinnedSnapshotDoNotDiscardChanges()
    {
        var (key, space, epoch, zero) = await StartStream();
        await Sql("""
            INSERT INTO planning.task(workspace_id,id,title,created_at,state,version)
            SELECT $1, uuidv7(), 'seed', now(), 'open', 1 FROM generate_series(1,101)
            """, space);
        async Task<JsonElement> Snapshot(string? page) => JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(key, space, page, default)), Wire.Options);
        var initial = await Snapshot(null);
        Assert.Equal(100, initial.GetProperty("records").GetArrayLength());
        await Stream(r => r.Push(key, space, epoch, CreateTask(), default));
        var final = await Snapshot(initial.GetProperty("nextPageToken").GetString());
        Assert.Equal(1, final.GetProperty("records").GetArrayLength());
        Assert.Equal("0", final.GetProperty("asOfRevision").GetString());
        var one = (await Snapshot(null)).GetProperty("nextPageToken").GetString();
        var cursor = (await Snapshot(one)).GetProperty("finalCursor").GetString()!;
        await Sql("UPDATE sync.change_batch SET created_at=now()-interval '181 days' WHERE workspace_id=$1", space);
        await Stream(r => r.Changes(key, space, cursor, 1, default));
        Assert.Equal(1L, await Sql("SELECT min_revision FROM sync.sync_head WHERE workspace_id=$1", space));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.change_payload WHERE workspace_id=$1", space));
        Assert.Equal(1L, await Sql("SELECT count(*) FROM sync.receipt WHERE workspace_id=$1", space));
        await Assert.ThrowsAsync<ApiFault>(() => Stream(r => r.Changes(key, space, zero, 1, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Stream(r => r.Changes(key, space, cursor + "x", 1, default)));
        await Sql("UPDATE sync.sync_head SET epoch=uuidv7() WHERE workspace_id=$1", space);
        await Assert.ThrowsAsync<ApiFault>(() => Stream(r => r.Changes(key, space, cursor, 1, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Stream(r => r.Push(key, space, epoch, CreateTask(), default)));
    }

    [Fact]
    public async Task AndroidHttpPullAckConflictAndExactVersions()
    {
        await Register();
        await using var app = await StartHost();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var login = await http.PostAsJsonAsync("auth/login", new SignIn(address, password, "android"));
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        http.DefaultRequestHeaders.Authorization = new("Bearer", body.GetProperty("accessToken").GetString());
        var space = body.GetProperty("workspaceIds")[0].GetGuid();
        var snapshot = await http.GetFromJsonAsync<JsonElement>($"sync/snapshot?workspaceId={space}");
        var epoch = snapshot.GetProperty("epoch").GetGuid();
        var zero = snapshot.GetProperty("finalCursor").GetString()!;
        async Task<JsonElement> Send(params Command[] commands)
        {
            var response = await http.PostAsJsonAsync("sync/push", new Push(1, space, epoch, commands));
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("results");
        }
        var cmd = CreateTask();
        var result = (await Send(cmd))[0];
        var target = result.GetProperty("resultIds")[1].GetGuid();
        var change = new Command(Guid.NewGuid(), target, "SetOccurrenceState", "1",
            JsonSerializer.SerializeToElement(new { state = "done", changedAt = "2027-01-01T10:35:00+03:30" }));
        var responses = await Send(change, change with { OperationId = Guid.NewGuid() });
        Assert.Equal("accepted", responses[0].GetProperty("status").GetString());
        Assert.Equal("conflict", responses[1].GetProperty("status").GetString());
        Assert.False(responses[1].TryGetProperty("revision", out _));
        async Task<JsonElement> Page(string cursor) => await http.GetFromJsonAsync<JsonElement>(
            $"sync/changes?workspaceId={space}&limit=1&cursor={cursor}");
        var first = await Page(zero);
        Assert.True(first.GetProperty("hasMore").GetBoolean());
        var second = await Page(first.GetProperty("nextCursor").GetString()!);
        Assert.False(second.GetProperty("hasMore").GetBoolean());
        static string? State(JsonElement page, int index) => page.GetProperty("batches")[0]
            .GetProperty("changes")[index].GetProperty("value").GetProperty("state").GetString();
        Assert.Equal("open", State(first, 1));
        Assert.Equal("done", State(second, 0));
        foreach (var cursor in new[] { second.GetProperty("nextCursor").GetString()!, zero })
            Assert.Equal(HttpStatusCode.NoContent,
                (await http.PostAsJsonAsync("sync/ack", new Ack(space, epoch, cursor))).StatusCode);
        Assert.Equal(2L, await Sql("SELECT last_applied FROM sync.device_cursor WHERE workspace_id=$1", space));
        var receipt = await http.GetFromJsonAsync<JsonElement>($"sync/receipts/{cmd.OperationId}?workspaceId={space}");
        Assert.Equal("1", receipt.GetProperty("revision").GetString());
    }
}
