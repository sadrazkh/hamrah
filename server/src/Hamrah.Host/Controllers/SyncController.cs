using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.AspNetCore.Mvc;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/sync")]
public sealed class SyncController(Replication replication, IServiceScopeFactory scopes, IAccounts accounts,
    IConfiguration configuration)
    : ControllerBase
{
    [HttpGet("/v1/capabilities")]
    public async Task<object> Capabilities(CancellationToken ct)
    {
        await accounts.Check(await HttpContext.Credentials(), ct);
        return new { supportedSchemas = new[] { 1 }, maxCommands = 25, maxBodyBytes = 262144,
            experimentalAccountSuspension = configuration.GetValue<bool>("Experimental:AccountSuspension") &&
                HttpContext.RequestServices.GetService<Hamrah.Access.IClosureJournal>() != null,
            writingVersion = 1,
            guestImport = new { maxItems = 250, maxPartItems = 25, reviewMinutes = 15,
                kinds = new[] { "task", "ledger_account", "category", "entry", "note", "journal", "due_plan" } },
            registeredReads = new[] { "Today", "ReviewMoney", "ReviewDraft", "ReviewSchedule" },
            supportedCommands = IPlanning.Supported.Concat(IFinance.Supported).Concat(IAssistant.Supported).Concat(IPlanning.WritingCommands),
            voiceEnabled = false, liveEnabled = configuration.GetValue<bool>("Hints:Enabled") };
    }

    [HttpPost("push")]
    public async Task<IActionResult> Push(Push input, CancellationToken ct)
    {
        var credential = await HttpContext.Credentials();
        if (input.WritingVersion is not (null or 1) || input.SchemaVersion != 1 || input.Epoch == default || input.Commands is not { Length: >= 1 and <= 25 }
            || input.Commands.Any(c => c == null || c.OperationId.Version is not (4 or 7)
                || c.Payload.ValueKind != JsonValueKind.Object || string.IsNullOrEmpty(c.Type)
                || IPlanning.WritingCommands.Contains(c.Type) && input.WritingVersion != 1)) throw ApiFault.Invalid;
        var results = new List<Outcome>();
        foreach (var command in input.Commands)
        {
            await using var scope = scopes.CreateAsyncScope();
            var handler = scope.ServiceProvider.GetRequiredService<Replication>();
            results.Add(await handler.Push(credential, input.WorkspaceId, input.Epoch, command, ct));
        }
        return new JsonResult(new { results }, Wire.Options);
    }

    [HttpGet("receipts/{operationId}")]
    public async Task<IActionResult> Receipt(Guid workspaceId, Guid operationId, CancellationToken ct) =>
        new JsonResult(await replication.Receipt(await HttpContext.Credentials(), workspaceId, operationId, ct),
            Wire.Options);

    [HttpGet("writing")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<object> Writing(Guid workspaceId, Guid epoch, int writingVersion, Guid? after,
        long? revision, CancellationToken ct)
    {
        if (writingVersion != 1 || epoch == default || after.HasValue != revision.HasValue) throw ApiFault.Invalid;
        return await replication.Writing(await HttpContext.Credentials(), workspaceId, epoch, after, revision, ct);
    }

    [HttpGet("trash")]
    public async Task<TrashPage> Trash(Guid workspaceId, Guid? after, CancellationToken ct) =>
        await replication.Trash(await HttpContext.Credentials(), workspaceId, after, ct);

    [HttpGet("snapshot")]
    public async Task<object> Snapshot(Guid workspaceId, string? pageToken, CancellationToken ct) =>
        await replication.Snapshot(await HttpContext.Credentials(), workspaceId, pageToken, ct);

    [HttpGet("changes")]
    public async Task<object> Changes(Guid workspaceId, string cursor, CancellationToken ct, int limit = 50) =>
        await replication.Changes(await HttpContext.Credentials(), workspaceId, cursor, limit, ct);

    [HttpPost("ack")]
    public async Task<IActionResult> Ack(Ack input, CancellationToken ct)
    {
        await replication.Ack(await HttpContext.Credentials(), input, ct);
        return NoContent();
    }
}
