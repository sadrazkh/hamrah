using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/auth"), EnableRateLimiting("accounts")]
public sealed class RecoveryController(IAccountRecovery recovery) : ControllerBase
{
    [HttpPost("password")]
    public async Task<IActionResult> Change(PasswordChange input, CancellationToken ct)
    {
        await recovery.ChangePassword(await HttpContext.Credentials(), input, ct);
        return NoContent();
    }

    [HttpGet("recovery-code")]
    public async Task<RecoveryCodeStatus> Status(CancellationToken ct) =>
        await recovery.RecoveryStatus(await HttpContext.Credentials(), ct);

    [HttpPost("recovery-code")]
    public async Task<RecoveryCode> Create(RecoveryCodeRequest input, CancellationToken ct) =>
        await recovery.CreateRecoveryCode(await HttpContext.Credentials(), input, ct);

    // Needs no session and grants none. Ambient cookies are ignored, as in email completion.
    [HttpPost("recover")]
    public async Task<IActionResult> Recover(PasswordRecovery input, CancellationToken ct)
    {
        await recovery.Recover(input, ct);
        return NoContent();
    }
}
