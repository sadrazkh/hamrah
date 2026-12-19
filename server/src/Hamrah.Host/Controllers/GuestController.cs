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
    public async Task<ActionResult<GuestStatus>> Part(GuestChunk input, CancellationToken ct)
    {
        try { return await transfer.Upload(await HttpContext.Credentials(), input, ct); }
        catch (GuestBalanceReview review)
        {
            return new ObjectResult(new
            {
                type = "about:blank", title = "Review the account balance", status = 409,
                traceId = HttpContext.TraceIdentifier, code = "guest.balance_review",
                review.SourceId, review.Warning, reviewToken = review.Token
            }) { StatusCode = 409, ContentTypes = { "application/problem+json" } };
        }
    }

    [HttpGet("{importId:guid}")]
    public async Task<GuestStatus> Status(Guid importId, CancellationToken ct) =>
        await transfer.Status(await HttpContext.Credentials(), importId, ct);

    [HttpPost("cancel")]
    public async Task<GuestStatus> Cancel(GuestCancel input, CancellationToken ct) =>
        await transfer.Cancel(await HttpContext.Credentials(), input, ct);
}
