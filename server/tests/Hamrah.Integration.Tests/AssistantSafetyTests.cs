using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Persistence;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task AssistantHttpReviewRejectsMissingOffsetAndCanApproveTaskAlone()
    {
        var (key, space, epoch, _) = await StartStream();
        await using var app = await StartHost();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single() + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        http.DefaultRequestHeaders.Authorization = new("Bearer", key.Secret);
        var capabilities = await http.GetFromJsonAsync<JsonElement>("capabilities");
        Assert.False(capabilities.GetProperty("voiceEnabled").GetBoolean());
        var supported = capabilities.GetProperty("supportedCommands").EnumerateArray().Select(c => c.GetString()).ToArray();
        foreach (var name in IAssistant.Supported) Assert.Contains(name, supported);

        async Task<string?> Send(Command cmd)
        {
            using var response = await http.PostAsJsonAsync("sync/push", new Push(1, space, epoch, [cmd]));
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            return body.GetProperty("results")[0].GetProperty("status").GetString();
        }
        async Task<JsonElement[]> Read()
        {
            var page = await http.GetFromJsonAsync<JsonElement>($"sync/snapshot?workspaceId={space}");
            return page.GetProperty("records").EnumerateArray().ToArray();
        }
        Command Capture(string capturedAt) => Make("CaptureText", new
        {
            text = "Spent 250 on coffee. Call Sara tomorrow at 9 am.", capturedAt,
            timeZone = Zone, locale = "en", allowExternalProcessing = false
        });
        Assert.Equal("rejected", await Send(Capture("2026-12-17T14:10:00")));
        var command = Capture(CaptureInstant);
        Assert.Equal("accepted", await Send(command));
        var proposals = await Read();
        AssertNoDraftEffects(proposals);
        var id = Draft(proposals, "CreateTask").GetProperty("id").GetGuid();
        var approve = Make("ConfirmDraftItems", new
        {
            items = new[] { new { itemId = id, version = "1" } }, targets = Array.Empty<Target>()
        }, command.EntityId, "1");
        Assert.Equal("accepted", await Send(approve));
        var rows = await Read();
        Assert.Single(Kind(rows, "task"));
        Assert.Single(Kind(rows, "reminder"));
        Assert.Empty(Kind(rows, "entry"));
        var unresolved = Draft(rows, "RecordExpense").GetProperty("value");
        Assert.Equal(3, unresolved.GetProperty("missing").GetArrayLength());
    }

    [Fact]
    public async Task AssistantReplayRequiresEntireOriginalSelectionAndApproval()
    {
        var s = await CaptureCoffee();
        var edit = Make("ReviseDraftItem", new
            { field = "amount", mode = "freeText", value = "۲۵۰ هزار تومان" }, s.ExpenseId, "1");
        Assert.Equal("accepted", (await s.Plan.Push(edit)).Status);
        var group = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"), (s.TaskId, "1"));
        var approved = AcceptWarning(group, await s.Plan.Push(group));
        var result = await s.Plan.Push(approved);
        Assert.Equal("accepted", result.Status);
        var changed = s.MoneyTargets;
        changed[0] = changed[0] with { Version = "2" };
        var altered = s.Confirm(changed, (s.ExpenseId, "2"), (s.TaskId, "1"));
        foreach (var replay in new[] {
            s.Confirm([], (s.TaskId, "1")),
            altered with { Warnings = approved.Warnings },
            group with { OperationId = Guid.CreateVersion7() }
        })
        {
            var refusal = await s.Plan.Push(replay);
            Assert.Equal("draft.reconcile", refusal.Code);
            Assert.Null(refusal.ResultIds);
        }
        var exact = await s.Plan.Push(approved with { OperationId = Guid.CreateVersion7() });
        Assert.Equal("alreadyApplied", exact.Status);
        Assert.Equal(result.Revision, exact.Revision);
        Assert.Equal(-2500000m, await s.Book.Balance(s.Cash));
    }

    [Fact]
    public async Task AssistantFailureAfterReceiptFlushRollsBackBothModulesAndAllowsRetry()
    {
        var s = await CaptureCoffee();
        await s.Plan.Push(s.ResolveAmount());
        var group = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"), (s.TaskId, "1"));
        var approved = AcceptWarning(group, await s.Plan.Push(group));
        await using (var lifetime = root.CreateAsyncScope())
        {
            var services = lifetime.ServiceProvider;
            var sync = services.GetServices<IParticipant>().Single(p => p.Order == 20).Context;
            sync.SavedChanges += (_, args) =>
            {
                Assert.True(args.EntitiesSavedCount > 0);
                throw new IOException("Synthetic failure after the sync flush");
            };
            await Assert.ThrowsAsync<IOException>(() => services.GetRequiredService<Replication>()
                .Push(s.Book.Key, s.Book.Space, s.Book.Epoch, approved, default));
        }
        var rows = await s.Plan.Records();
        AssertNoDraftEffects(rows);
        Assert.Empty(Kind(rows, "action_history"));
        Assert.Equal(0m, await s.Book.Balance(s.Cash));
        Assert.All(Kind(rows, "draft_item"), row =>
            Assert.Equal("ready", row.GetProperty("value").GetProperty("state").GetString()));
        Assert.Equal("accepted", (await s.Plan.Push(approved)).Status);
        Assert.Equal(-2500000m, await s.Book.Balance(s.Cash));
        Assert.Single(Kind(await s.Plan.Records(), "task"));
    }

    [Fact]
    public async Task AssistantPurgeRedactsSourceButKeepsConsumptionAndPayment()
    {
        var s = await CaptureCoffee("en");
        await s.Plan.Push(s.ResolveAmount());
        var group = s.Confirm(s.MoneyTargets, (s.ExpenseId, "2"), (s.TaskId, "1"));
        var approved = AcceptWarning(group, await s.Plan.Push(group));
        Assert.Equal("accepted", (await s.Plan.Push(approved)).Status);
        var task = Assert.Single(Kind(await s.Plan.Records(), "task")).GetProperty("id").GetGuid();
        Assert.Contains("Sara", (await s.Plan.Changes()).GetRawText(), StringComparison.OrdinalIgnoreCase);
        var trash = Make("TrashTask", new { calendarVersion = "1" }, task, "1");
        Assert.Equal("accepted", (await s.Plan.Push(trash)).Status);
        Assert.Equal("accepted", (await s.Plan.Push(Make("PurgeTask", new { }, task, "2"))).Status);
        var retry = await s.Plan.Push(approved with { OperationId = Guid.CreateVersion7() });
        Assert.Equal("alreadyApplied", retry.Status);
        var rows = await s.Plan.Records();
        Assert.Empty(Kind(rows, "task"));
        Assert.Single(Kind(rows, "draft_item"));
        Assert.Equal(2, Kind(rows, "draft_use").Length);
        Assert.Equal(2, Kind(rows, "posting").Length);
        Assert.DoesNotContain("Sara", (await s.Plan.Changes()).GetRawText(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal(true, await Sql("SELECT payload='{}'::jsonb AND state='erased' FROM assistant.draft_item WHERE id=$1", s.TaskId));
    }
}
