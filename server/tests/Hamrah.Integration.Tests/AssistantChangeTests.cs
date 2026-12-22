using Hamrah.Contracts;
using Hamrah.Persistence;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static Command ChangePreview(params object[] items)
    {
        var cmd = Make("PreviewAssistantChanges", new { source = "user", items });
        return cmd with { EntityId = cmd.OperationId };
    }

    private static Command ApproveChanges(Command preview, params Guid[] selected) =>
        Make("ConfirmAssistantChanges", new { proposal = preview.Payload, selected }, preview.EntityId, "1");

    [Fact]
    public async Task AssistantChangesBindDraftEditsAndAllowSeparateApprovals()
    {
        var s = await CaptureCoffee();
        var proposal = ChangePreview(
            new { type = "ReviseDraftItem", targetId = s.ExpenseId, version = "1", changes = s.ResolveAmount().Payload },
            new { type = "DismissDraftItem", targetId = s.TaskId, version = "1", changes = new { } });
        Assert.Equal("preview", (await s.Plan.Push(proposal)).Status);
        Assert.Equal("1", Draft(await s.Plan.Records(), "RecordExpense").GetProperty("version").GetString());
        var changed = ChangePreview(new { type = "DismissDraftItem", targetId = s.ExpenseId, version = "1", changes = new { } });
        var forged = ApproveChanges(changed, s.ExpenseId) with { EntityId = proposal.EntityId };
        Assert.Equal("rejected", (await s.Plan.Push(forged)).Status);
        var approve = ApproveChanges(proposal, s.ExpenseId);
        var first = await s.Plan.Push(approve);
        Assert.Equal("accepted", first.Status);
        Assert.Equal(first.Revision, (await s.Plan.Push(approve)).Revision);
        Assert.Equal("conflict", (await s.Plan.Push(ApproveChanges(proposal, s.ExpenseId))).Status);
        Assert.Equal("accepted", (await s.Plan.Push(ApproveChanges(proposal, s.TaskId))).Status);
        var records = await s.Plan.Records();
        Assert.Equal("dismissed", Draft(records, "CreateTask").GetProperty("value").GetProperty("state").GetString());
        Assert.Equal("ready", Draft(records, "RecordExpense").GetProperty("value").GetProperty("state").GetString());
        AssertNoDraftEffects(records);
        var model = ChangePreview(new { type = "DismissDraftItem", targetId = s.ExpenseId,
            version = "2", changes = new { } });
        Assert.Equal("rejected", (await s.Plan.Push(Make("PreviewAssistantChanges",
            new { source = "model", items = model.Payload.GetProperty("items") }, model.EntityId)
            with { OperationId = model.OperationId })).Status);
        Assert.Equal("rejected", (await s.Plan.Push(ChangePreview(new { type = "DismissDraftItem",
            targetId = s.ExpenseId, version = "2", changes = new { }, modelTargetId = s.ExpenseId }))).Status);
    }

    [Fact]
    public async Task AssistantChangesPreservePurchaseDayAndRollbackMixedWarning()
    {
        var s = await CaptureCoffee();
        var task = Make("CreateTask", new { title = "Trash me" });
        Assert.Equal("accepted", (await s.Plan.Push(task)).Status);
        var buy = Expense(s.Cash, s.Food, "2000");
        var paid = await s.Plan.Push(AcceptWarning(buy, await s.Plan.Push(buy)));
        Assert.Equal("accepted", paid.Status);
        var trash = new { type = "TrashTask", targetId = task.EntityId, version = "1", changes = new { calendarVersion = "0" } };
        var correct = new { type = "CorrectEntry", targetId = buy.EntityId, version = "1",
            changes = new { effectiveEntryId = buy.EntityId, amount = "4000", currency = "IRR" } };
        var owner = (Guid)(await Sql("SELECT user_id FROM access.membership WHERE workspace_id=$1", s.Plan.Space))!;
        await using (var lifetime = root.CreateAsyncScope())
        {
            var other = await lifetime.ServiceProvider.GetRequiredService<CreateWorkspace>()
                .Execute(owner, "Other", "en", default);
            var foreign = new Book(this, s.Book.Key, other.WorkspaceId, other.Epoch);
            Assert.Equal("rejected", (await foreign.Push(ChangePreview(trash))).Status);
            Assert.Equal("rejected", (await foreign.Push(ChangePreview(correct))).Status);
        }
        var review = ChangePreview(trash, correct);
        Assert.Equal("preview", (await s.Plan.Push(review)).Status);
        var approval = ApproveChanges(review, task.EntityId, buy.EntityId);
        var warning = await s.Plan.Push(approval);
        var retry = AcceptWarning(approval, warning);
        Assert.Single(Kind(await s.Plan.Records(), "task"));
        Assert.Equal(-2000m, await s.Book.Balance(s.Cash));
        await using (var lifetime = root.CreateAsyncScope())
        {
            var services = lifetime.ServiceProvider;
            var sync = services.GetServices<IParticipant>().Single(p => p.Order == 20).Context;
            sync.SavedChanges += (_, _) => throw new IOException("Synthetic failure after the sync flush");
            await Assert.ThrowsAsync<IOException>(() => services.GetRequiredService<Replication>()
                .Push(s.Book.Key, s.Book.Space, s.Book.Epoch, retry, default));
        }
        Assert.Single(Kind(await s.Plan.Records(), "task"));
        Assert.Equal(-2000m, await s.Book.Balance(s.Cash));
        var accepted = await s.Plan.Push(retry);
        Assert.Equal("accepted", accepted.Status);
        Assert.Equal(accepted.Revision, (await s.Plan.Push(retry)).Revision);
        Assert.Equal(-4000m, await s.Book.Balance(s.Cash));
        var rows = await s.Plan.Records();
        Assert.Empty(Kind(rows, "task"));
        Assert.Equal(3, Kind(rows, "entry").Length);
        var replacement = Assert.Single(Kind(rows, "entry"), e => e.GetProperty("value").TryGetProperty("replacesId", out _));
        var cancel = ChangePreview(new { type = "CancelEntry", targetId = buy.EntityId, version = "2",
            changes = new { effectiveEntryId = replacement.GetProperty("id").GetGuid() } });
        Assert.Equal("preview", (await s.Plan.Push(cancel)).Status);
        var reverse = ApproveChanges(cancel, buy.EntityId);
        var result = await s.Plan.Push(reverse);
        if (result.Warning != null) result = await s.Plan.Push(AcceptWarning(reverse, result));
        Assert.Equal("accepted", result.Status);
        Assert.Equal(0m, await s.Book.Balance(s.Cash));
        var history = await s.Plan.Records();
        Assert.Equal(4, Kind(history, "entry").Length);
        Assert.All(Kind(history, "entry"), e => Assert.Equal("2026-12-18",
            e.GetProperty("value").GetProperty("businessDate").GetString()));
        Assert.Equal("rejected", (await s.Plan.Push(ChangePreview(correct))).Status);

    }
}
