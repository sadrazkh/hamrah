using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/auth"), EnableRateLimiting("accounts")]
public sealed class SuspensionController(IAccountSuspension suspension, IConfiguration config) : ControllerBase
{
    private bool Enabled => config.GetValue<bool>("Experimental:AccountSuspension") &&
        HttpContext.RequestServices.GetService<Hamrah.Access.IClosureJournal>() != null;

    [HttpPost("close")]
    public async Task<IActionResult> Close(CloseAccount input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var credential = await HttpContext.Credentials();
        await suspension.Suspend(credential, input, ct);
        if (credential.Channel == "web")
            Response.Cookies.Delete(Api.Cookie, new CookieOptions
                { HttpOnly = true, Secure = true, Path = "/", SameSite = SameSiteMode.Strict });
        return Accepted();
    }

    [HttpPost("cancel-closure")]
    public async Task<IActionResult> Cancel(CancelClosure input, CancellationToken ct)
    {
        // Disabling new suspensions must not strand an existing recovery window.
        await suspension.Cancel(input, ct);
        return NoContent();
    }
}
