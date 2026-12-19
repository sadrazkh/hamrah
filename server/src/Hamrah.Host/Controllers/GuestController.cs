using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.AspNetCore.Mvc;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/guest")]
public sealed class GuestController(GuestTransfer transfer) : ControllerBase
{
    [HttpPost("preview")]
    public async Task<GuestPlan> Preview(GuestPreview input, CancellationToken ct) =>
        await transfer.Preview(await HttpContext.Credentials(), input, ct);

    [HttpPost("approve")]
    public async Task<GuestStatus> Approve(GuestApproval input, CancellationToken ct) =>
        await transfer.Approve(await HttpContext.Credentials(), input, ct);

    [HttpPost("chunks")]
    public async Task<GuestStatus> Part(GuestChunk input, CancellationToken ct) =>
        await transfer.Upload(await HttpContext.Credentials(), input, ct);

    [HttpGet("{importId:guid}")]
    public async Task<GuestStatus> Status(Guid importId, CancellationToken ct) =>
        await transfer.Status(await HttpContext.Credentials(), importId, ct);

    [HttpPost("cancel")]
    public async Task<GuestStatus> Cancel(GuestCancel input, CancellationToken ct) =>
        await transfer.Cancel(await HttpContext.Credentials(), input, ct);
}
