using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;

namespace Hamrah.Host.Controllers;

[ApiController, Route("health"), ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class HealthController(IDatabaseStatus database, DeploymentSettings settings) : ControllerBase
{
    [HttpGet("live")]
    public IActionResult Live() => NoContent();

    [HttpGet("ready")]
    public async Task<IActionResult> Ready(CancellationToken ct)
    {
        if (!settings.Ready) return StatusCode(StatusCodes.Status503ServiceUnavailable);
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(4));
        try
        {
            if (await database.IsReady(limit.Token)) return NoContent();
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            // Keep database names, addresses and driver details out of public responses.
        }
        return StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
}
