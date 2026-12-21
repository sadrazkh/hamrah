using System.Text.Json;
using Hamrah.Contracts;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static async Task ExpectRecoveryFault(string code, Func<Task> request)
    {
        var fault = await Assert.ThrowsAsync<ApiFault>(request);
        Assert.Equal(code, fault.Code);
        Assert.Equal(code == "receipt.missing" ? 404 : 409, fault.Status);
    }

    [Fact]
    public async Task RestoreFloorRequiresContiguousRevisionsAndCompletePayloads()
    {
        var (key, space, epoch, zero) = await StartStream();
        async Task<JsonElement> Pull(string cursor) => JsonSerializer.SerializeToElement(
            await Stream(r => r.Changes(key, space, cursor, 1, default)), Wire.Options);

        var first = CreateTask();
        await Stream(r => r.Push(key, space, epoch, first, default));
        var one = (await Pull(zero)).GetProperty("nextCursor").GetString()!;
        for (var i = 0; i < 3; i++)
            await Stream(r => r.Push(key, space, epoch, CreateTask(), default));
        await Sql("""
            UPDATE sync.change_batch SET created_at=now()-interval '181 days'
            WHERE workspace_id=$1 AND revision IN (1,3)
            """, space);
        var second = await Pull(one);
        Assert.Equal("2", Assert.Single(second.GetProperty("batches").EnumerateArray()).GetProperty("revision").GetString());
        Assert.True(second.GetProperty("hasMore").GetBoolean());
        Assert.Equal(1L, await Sql("SELECT min_revision FROM sync.sync_head WHERE workspace_id=$1", space));
        Assert.Equal("1", (await Stream(r => r.Receipt(key, space, first.OperationId, default))).Revision);
        await ExpectRecoveryFault("sync.snapshot_required", () => Pull(zero));

        // A later intact revision cannot hide a missing batch even with a one-batch page.
        var two = second.GetProperty("nextCursor").GetString()!;
        await Stream(async r => { await r.Ack(key, new(space, epoch, two), default); return true; });
        await Sql("DELETE FROM sync.change_batch WHERE workspace_id=$1 AND revision=3", space);
        await ExpectRecoveryFault("sync.snapshot_required", () => Pull(two));
        await Sql("DELETE FROM sync.change_payload WHERE workspace_id=$1", space);
        await ExpectRecoveryFault("sync.snapshot_required", () => Pull(one));
        Assert.Equal(2L, await Sql("SELECT last_applied FROM sync.device_cursor WHERE workspace_id=$1", space));
        var snapshot = JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(key, space, null, default)), Wire.Options);
        Assert.Equal("4", snapshot.GetProperty("asOfRevision").GetString());
        Assert.Empty((await Pull(snapshot.GetProperty("finalCursor").GetString()!))
            .GetProperty("batches").EnumerateArray());
    }

    [Fact]
    public async Task RestoreGenerationReconcilesPaymentEvidenceWithoutReplayingUnknownWrites()
    {
        var book = await BookSetup();
        var key = book.Key;
        var space = book.Space;
        var cash = await book.Open("bank", "10000000");
        var category = await book.Open("expense");
        var paid = Expense(cash, category);
        var unknown = Expense(cash, category);
        var pending = new List<Command> { paid, unknown };
        Assert.Equal("accepted", (await book.Push(paid)).Status);

        async Task<JsonElement> Image(string? token = null) => JsonSerializer.SerializeToElement(
            await Stream(r => r.Snapshot(key, space, token, default)), Wire.Options);
        var ahead = (await Image()).GetProperty("finalCursor").GetString()!;
        await Sql("""
            INSERT INTO planning.task(workspace_id,id,title,created_at,state,version)
            SELECT $1, uuidv7(), 'seed', now(), 'open', 1 FROM generate_series(1,101)
            """, space);
        var stale = (await Image()).GetProperty("nextPageToken").GetString()!;
        var epoch = (Guid)(await Sql("""
            UPDATE sync.sync_head SET epoch=uuidv7(), revision=0, min_revision=0
            WHERE workspace_id=$1 RETURNING epoch
            """, space))!;
        await ExpectRecoveryFault("sync.epoch_changed", () => book.Push(unknown));
        await ExpectRecoveryFault("sync.snapshot_required", () => Image(stale));
        await ExpectRecoveryFault("sync.snapshot_required", () =>
            Stream(r => r.Changes(key, space, ahead, 10, default)));

        var start = await Image();
        Assert.False(start.TryGetProperty("finalCursor", out _));
        var next = start.GetProperty("nextPageToken").GetString()!;
        await ExpectRecoveryFault("sync.snapshot_required", () =>
            Stream(r => r.Changes(key, space, next, 10, default)));
        var concurrent = CreateTask();
        await Stream(r => r.Push(key, space, epoch, concurrent, default));
        var interrupted = await Image(next);
        var end = await Image(next);
        Assert.Equal(interrupted.GetProperty("records").GetRawText(), end.GetProperty("records").GetRawText());
        Assert.Equal("0", end.GetProperty("asOfRevision").GetString());
        Assert.Equal(epoch, end.GetProperty("epoch").GetGuid());
        var records = new[] { start, end }.SelectMany(p => p.GetProperty("records").EnumerateArray())
            .Select(r => r.Deserialize<Change>(Wire.Options)!).ToArray();
        Assert.DoesNotContain(records, r => r.Id == concurrent.EntityId);
        var cursor = end.GetProperty("finalCursor").GetString()!;
        var delta = JsonSerializer.SerializeToElement(await Stream(r =>
            r.Changes(key, space, cursor, 10, default)), Wire.Options);
        Assert.Equal(concurrent.OperationId, Assert.Single(delta.GetProperty("batches").EnumerateArray())
            .GetProperty("operationId").GetGuid());

        // The old receipt proves an effect, never a cursor for this generation.
        foreach (var command in pending.ToArray())
        {
            Outcome receipt;
            try { receipt = await Stream(r => r.Receipt(key, space, command.OperationId, default)); }
            catch (ApiFault e) when (e.Status == 404 && e.Code == "receipt.missing") { continue; }
            Assert.Equal(book.Epoch, receipt.Epoch);
            Assert.Equal("accepted", receipt.Status);
            Assert.Single(records, r => r.Kind == "entry" && r.Id == command.EntityId &&
                r.Value!.Value.GetProperty("operationId").GetGuid() == command.OperationId);
            pending.Remove(command);
        }
        Assert.Same(unknown, Assert.Single(pending));
        Assert.Equal(7500000m, await book.Balance(cash));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE operation_id=$1", unknown.OperationId));
        Assert.Equal(1L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", space));
    }
}
