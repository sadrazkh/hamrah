using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private const string CaptureInstant = "2026-12-17T14:10:00+03:30";

    private sealed record DraftScenario(Planner Plan, Book Book, Wallet Cash, Wallet Food, Guid CaptureId,
        Guid ExpenseId, Guid TaskId)
    {
        public Target[] MoneyTargets =>
        [
            new("ledger_account", Cash.Id, "1"),
            new("category", Food.Reference, "1"),
            new("ledger_account", Food.Id, "1")
        ];

        public Command ResolveAmount() => Make("ReviseDraftItem", new
            { field = "amount", mode = "choice", value = "2500000" }, ExpenseId, "1");

        public Command Confirm(Target[] targets, params (Guid Id, string Version)[] selected) =>
            Make("ConfirmDraftItems", new
            {
                items = selected.Select(i => new { itemId = i.Id, version = i.Version }),
                targets
            }, CaptureId, "1");
    }

    private static JsonElement Draft(JsonElement[] rows, string intent) =>
        Assert.Single(Kind(rows, "draft_item"), row =>
            row.GetProperty("value").GetProperty("intent").GetString() == intent);

    private async Task<DraftScenario> CaptureCoffee(string locale = "fa-IR", string capturedAt = CaptureInstant)
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var book = new Book(this, key, space, epoch);
        var cash = await book.Open("cash");
        var food = await book.Open("expense");
        var text = locale == "fa-IR"
            ? "۲۵۰ برای قهوه دادم، فردا ساعت ۹ با سارا تماس بگیرم"
            : "Spent 250 on coffee. Call Sara tomorrow at 9 am.";
        var capture = Make("CaptureText", new
            { text, locale, capturedAt, timeZone = Zone, allowExternalProcessing = false });
        var receipt = await plan.Push(capture);
        Assert.Equal("accepted", receipt.Status);
        Assert.Equal(receipt.Revision, (await plan.Push(capture)).Revision);
        var rows = await plan.Records();
        var source = Assert.Single(Kind(rows, "capture")).GetProperty("value");
        Assert.Equal(DateTimeOffset.Parse(capturedAt), source.GetProperty("capturedAt").GetDateTimeOffset());
        Assert.Equal(Zone, source.GetProperty("timeZone").GetString());
        Assert.False(source.TryGetProperty("text", out _));
        Assert.Equal(2, Kind(rows, "draft_item").Length);
        var purchase = Draft(rows, "RecordExpense");
        var proposal = purchase.GetProperty("value");
        Assert.Equal("incomplete", proposal.GetProperty("state").GetString());
        Assert.Equal("amount", Assert.Single(proposal.GetProperty("missing").EnumerateArray()).GetString());
        var details = proposal.GetProperty("payload");
        Assert.False(details.TryGetProperty("amount", out _));
        Assert.Equal(cash.Id, details.GetProperty("accountId").GetGuid());
        Assert.Equal(food.Reference, details.GetProperty("categoryId").GetGuid());
        var task = Draft(rows, "CreateTask");
        Assert.Equal("ready", task.GetProperty("value").GetProperty("state").GetString());
        AssertNoDraftEffects(rows);
        return new(plan, book, cash, food, capture.EntityId, purchase.GetProperty("id").GetGuid(),
            task.GetProperty("id").GetGuid());
    }

    private static void AssertNoDraftEffects(JsonElement[] rows)
    {
        foreach (var kind in new[] { "entry", "posting", "task", "occurrence", "draft_use" })
            Assert.Empty(Kind(rows, kind));
    }

    private static Command AcceptWarning(Command cmd, Outcome outcome)
    {
        Assert.Equal("needsConfirmation", outcome.Status);
        Assert.Null(outcome.Revision);
        Assert.NotNull(outcome.Warning);
        Assert.Equal("balance.unknown", outcome.Warning.Code);
        return cmd with { OperationId = Guid.CreateVersion7(), Warnings = [outcome.Warning] };
    }

    [Fact]
    public async Task AssistantExpenseKeepsTheNamedPastDayAndNeverDraftsIncome()
    {
        var (key, space, epoch, cursor) = await StartStream();
        var plan = new Planner(this, key, space, epoch, cursor);
        var book = new Book(this, key, space, epoch);
        var cash = await book.Open("cash");
        var food = await book.Open("expense");
        Command Capture(string text) => Make("CaptureText", new
            { text, locale = "fa-IR", capturedAt = CaptureInstant, timeZone = Zone, allowExternalProcessing = false });
        foreach (var text in new[] { "حقوقم ۳۰ میلیون تومان واریز شد", "هر روز ساعت ۸ یادآوری کن ورزش" })
        {
            var refused = await plan.Push(Capture(text));
            Assert.Equal("rejected", refused.Status);
            Assert.Equal("draft.rephrase", refused.Code);
        }
        Assert.Empty(Kind(await plan.Records(), "draft_item"));

        var capture = Capture("دیروز ۲۰۰ هزار تومان ناهار خریدم");
        Assert.Equal("accepted", (await plan.Push(capture)).Status);
        var item = Draft(await plan.Records(), "RecordExpense");
        Assert.Equal("ready", item.GetProperty("value").GetProperty("state").GetString());
        Assert.Equal(DateTimeOffset.Parse("2026-12-16T12:00:00+03:30"),
            item.GetProperty("value").GetProperty("payload").GetProperty("occurredAt").GetDateTimeOffset());
        var confirm = Make("ConfirmDraftItems", new
        {
            items = new[] { new { itemId = item.GetProperty("id").GetGuid(), version = "1" } },
            targets = new Target[] { new("ledger_account", cash.Id, "1"), new("category", food.Reference, "1"),
                new("ledger_account", food.Id, "1") }
        }, capture.EntityId, "1");
        var approved = AcceptWarning(confirm, await plan.Push(confirm));
        Assert.Equal("accepted", (await plan.Push(approved)).Status);
        var entry = Assert.Single(Kind(await plan.Records(), "entry")).GetProperty("value");
        Assert.Equal("2026-12-16", entry.GetProperty("businessDate").GetString());
        Assert.Equal(2000000m, await book.Balance(food));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AssistantGroupedApprovalRechecksWarningsAndCommitsOneBatch(bool advanceRevision)
    {
        var s = await CaptureCoffee();
        var revised = await s.Plan.Push(s.ResolveAmount());
        Assert.Equal("accepted", revised.Status);
        Assert.Equal("2", revised.EntityVersion);
        var drafts = await s.Plan.Records();
        var expense = Draft(drafts, "RecordExpense").GetProperty("value");
        Assert.Equal("2500000", expense.GetProperty("payload").GetProperty("amount").GetString());
        Assert.Equal("1", Draft(drafts, "CreateTask").GetProperty("version").GetString());
        var group = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"), (s.TaskId, "1"));
        var warning = await s.Plan.Push(group);
        var approved = AcceptWarning(group, warning);
        Assert.Equal(revised.Revision, warning.Warning!.ObservedRevision);
        AssertNoDraftEffects(await s.Plan.Records());
        if (advanceRevision)
        {
            await s.Book.Open("income");
            var stale = await s.Plan.Push(approved);
            approved = AcceptWarning(group, stale);
            Assert.NotEqual(warning.Warning.ObservedRevision, stale.Warning!.ObservedRevision);
            AssertNoDraftEffects(await s.Plan.Records());
        }

        var receipts = await Task.WhenAll(s.Plan.Push(approved), s.Plan.Push(approved));
        Assert.All(receipts, result => Assert.Equal("accepted", result.Status));
        Assert.Equal(receipts[0].Revision, receipts[1].Revision);
        var batches = (await s.Plan.Changes()).GetProperty("batches").EnumerateArray();
        var changes = Assert.Single(batches, b => b.GetProperty("operationId").GetGuid() == approved.OperationId)
            .GetProperty("changes").EnumerateArray().ToArray();
        Assert.Single(Kind(changes, "task"));
        Assert.Single(Kind(changes, "occurrence"));
        Assert.Equal("2026-12-17", Assert.Single(Kind(changes, "entry")).GetProperty("value")
            .GetProperty("businessDate").GetString());
        var postings = Kind(changes, "posting").Select(p => p.GetProperty("value")).ToArray();
        Assert.Equal(2, postings.Length);
        Assert.All(postings, p => Assert.Equal("2500000", p.GetProperty("amount").GetString()));
        Assert.Equal(-2500000m, await s.Book.Balance(s.Cash));
        Assert.Equal(2500000m, await s.Book.Balance(s.Food));
        var uses = Kind(changes, "draft_use").Select(x => x.GetProperty("value"))
            .ToDictionary(x => x.GetProperty("itemId").GetGuid());
        Assert.Equal("2", uses[s.ExpenseId].GetProperty("approvedVersion").GetString());
        Assert.Equal("1", uses[s.TaskId].GetProperty("approvedVersion").GetString());
        foreach (var use in uses.Values)
        {
            var target = Assert.Single(Kind(changes, use.GetProperty("resultKind").GetString()!));
            Assert.Equal(target.GetProperty("id").GetGuid(), use.GetProperty("resultId").GetGuid());
            Assert.Equal(approved.OperationId, use.GetProperty("operationId").GetGuid());
        }
        Assert.Equal(2, Kind(changes, "action_history").Length);
        var rows = await s.Plan.Records();
        Assert.Equal(2, Kind(rows, "draft_use").Length);
        Assert.All(Kind(rows, "draft_item"), x =>
            Assert.Equal("used", x.GetProperty("value").GetProperty("state").GetString()));
    }

    [Fact]
    public async Task AssistantCompetingKeysConsumeOnlyTheTaskWhileAmountRemainsAmbiguous()
    {
        // The capture instant is already December 18 in Tehran. Tomorrow must be December 19.
        var s = await CaptureCoffee("en", When);
        var task = s.Confirm([], (s.TaskId, "1"));
        var competing = task with { OperationId = Guid.CreateVersion7() };
        var outcomes = await Task.WhenAll(s.Plan.Push(task), s.Plan.Push(competing));
        var accepted = Assert.Single(outcomes, o => o.Status == "accepted");
        var duplicate = Assert.Single(outcomes, o => o.Status == "alreadyApplied");
        Assert.Equal(accepted.OperationId, JsonSerializer.SerializeToElement(duplicate, Wire.Options)
            .GetProperty("originalOperationId").GetGuid());
        Assert.Equal(accepted.Revision, duplicate.Revision);
        var rows = await s.Plan.Records();
        Assert.Single(Kind(rows, "task"));
        Assert.Single(Kind(rows, "draft_use"));
        Assert.Empty(Kind(rows, "entry"));
        var slot = Assert.Single(Kind(rows, "occurrence")).GetProperty("value");
        Assert.Equal("2026-12-19", slot.GetProperty("plannedDate").GetString());
        Assert.Equal("09:00", slot.GetProperty("plannedTime").GetString());
        Assert.Equal("1", Draft(rows, "RecordExpense").GetProperty("version").GetString());
        Assert.Equal("2", Draft(rows, "CreateTask").GetProperty("version").GetString());
        var after = await s.Plan.Push(s.ResolveAmount());
        Assert.Equal(long.Parse(accepted.Revision!) + 1, long.Parse(after.Revision!));
        var payment = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"));
        var approved = AcceptWarning(payment, await s.Plan.Push(payment));
        Assert.Equal("accepted", (await s.Plan.Push(approved)).Status);
        rows = await s.Plan.Records();
        Assert.Equal("2026-12-18", Assert.Single(Kind(rows, "entry")).GetProperty("value")
            .GetProperty("businessDate").GetString());
        Assert.Equal(2, Kind(rows, "draft_use").Length);
        Assert.Single(Kind(rows, "occurrence"));
    }

    [Fact]
    public async Task AssistantPurchaseOnlyAndDismissalCannotReviveTheTask()
    {
        var s = await CaptureCoffee();
        Assert.Equal("accepted", (await s.Plan.Push(s.ResolveAmount())).Status);
        var payment = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"));
        var approved = AcceptWarning(payment, await s.Plan.Push(payment));
        Assert.Equal("accepted", (await s.Plan.Push(approved)).Status);
        var dismiss = Make("DismissDraftItem", new { }, s.TaskId, "1");
        Assert.Equal("accepted", (await s.Plan.Push(dismiss)).Status);
        var retry = await s.Plan.Push(s.Confirm([], (s.TaskId, "2")));
        Assert.Contains(retry.Status, new[] { "rejected", "conflict" });
        var rows = await s.Plan.Records();
        Assert.Empty(Kind(rows, "occurrence"));
        Assert.Empty(Kind(rows, "task"));
        Assert.Single(Kind(rows, "draft_use"));
        Assert.Equal(2, Kind(rows, "posting").Length);
        Assert.Equal("dismissed", Draft(rows, "CreateTask").GetProperty("value").GetProperty("state").GetString());
    }

    [Fact]
    public async Task AssistantRefusesIncompleteCrossSpaceAndMismatchedApprovals()
    {
        var s = await CaptureCoffee();
        var pending = s.Confirm(s.MoneyTargets, (s.ExpenseId, "1"), (s.TaskId, "1"));
        Assert.Contains((await s.Plan.Push(pending)).Status, new[] { "rejected", "conflict" });
        var owner = (Guid)(await Sql("SELECT user_id FROM access.membership WHERE workspace_id=$1", s.Plan.Space))!;
        await using var lifetime = root.CreateAsyncScope();
        var other = await lifetime.ServiceProvider.GetRequiredService<CreateWorkspace>()
            .Execute(owner, "Other", "en", default);
        var foreign = new Book(this, s.Book.Key, other.WorkspaceId, other.Epoch);
        Assert.Contains((await foreign.Push(s.ResolveAmount())).Status, new[] { "rejected", "conflict" });
        var foreignCash = await foreign.Open("cash");
        Assert.Equal("accepted", (await s.Plan.Push(s.ResolveAmount())).Status);
        var wrong = s.MoneyTargets;
        wrong[0] = wrong[0] with { Id = foreignCash.Id };
        var selected = s.Confirm(wrong, (s.ExpenseId, "2"), (s.TaskId, "1"));
        Assert.Contains((await s.Plan.Push(selected)).Status, new[] { "rejected", "conflict" });
        AssertNoDraftEffects(await s.Plan.Records());
        Assert.Equal(0m, await foreign.Balance(foreignCash));
    }
}
