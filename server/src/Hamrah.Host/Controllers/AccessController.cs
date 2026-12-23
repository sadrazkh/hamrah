using Hamrah.Contracts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/auth"), EnableRateLimiting("accounts")]
public sealed class AccessController(IAccounts accounts, IAntiforgery antiforgery) : ControllerBase
{
    private static readonly CookieOptions CookieOptions = new()
        { HttpOnly = true, Secure = true, Path = "/", SameSite = SameSiteMode.Strict };

    [HttpGet("csrf")]
    public object Csrf() => new { token = antiforgery.GetAndStoreTokens(HttpContext).RequestToken };

    [HttpPost("register")]
    public async Task<IActionResult> Register(UsernameRegistration input, CancellationToken ct)
    {
        await accounts.Register(input, ct);
        return NoContent();
    }

    [HttpPost("email")]
    public async Task<IActionResult> RequestEmail(EmailRequest input, CancellationToken ct)
    {
        await accounts.Request(input, ct);
        return Accepted();
    }

    [HttpPost("complete")]
    public async Task<IActionResult> Complete(EmailCompletion input, CancellationToken ct)
    {
        await accounts.Complete(input, ct);
        return NoContent();
    }

    private object Session(Issued issued)
    {
        var actor = issued.Actor;
        if (actor.Channel == "web")
        {
            Response.Cookies.Append(Api.Cookie, issued.AccessToken, CookieOptions);
            return actor;
        }
        return new { actor.SessionId, actor.DeviceId, actor.UserId, actor.ExpiresAt, actor.WorkspaceIds,
            actor.Channel, issued.AccessToken, issued.AccessExpiresAt, issued.RefreshToken };
    }

    public sealed record LoginRequest(string Password, string Channel, string? Email = null, string? Username = null);

    [HttpPost("login")]
    public async Task<object> Login(LoginRequest input, CancellationToken ct)
    {
        if (input.Channel == "web") await HttpContext.ValidateCsrf();
        else if (Request.Cookies.Count != 0) throw ApiFault.Forbidden;
        return Session(await accounts.Login(new(input.Email, input.Password, input.Channel, input.Username), ct));
    }

    public sealed record RefreshRequest(string RefreshToken);
    [HttpPost("refresh")]
    public async Task<object> Rotate(RefreshRequest input,
        [FromHeader(Name = "X-Rotation-Id")] Guid? attempt, CancellationToken ct)
    {
        if (Request.Cookies.Count != 0) throw ApiFault.Forbidden;
        return Session(await accounts.Rotate(input.RefreshToken, ct, attempt));
    }

    [HttpGet("session"), EnableRateLimiting("sessionChecks")]
    public async Task<Actor> Current(CancellationToken ct) => await accounts.Check(await HttpContext.Credentials(), ct);

    [HttpGet("devices")]
    public async Task<object> Devices(CancellationToken ct) =>
        new { devices = await accounts.Devices(await HttpContext.Credentials(), ct) };

    public sealed record DeviceRequest(Guid DeviceId);
    [HttpPost("revoke")]
    public async Task<IActionResult> Revoke(DeviceRequest input, CancellationToken ct)
    {
        if (input.DeviceId == default) throw ApiFault.Invalid;
        await accounts.Revoke(await HttpContext.Credentials(), input.DeviceId, ct);
        return NoContent();
    }

    public sealed record LogoutRequest;
    [HttpPost("logout")]
    public async Task<IActionResult> Logout(LogoutRequest input, CancellationToken ct)
    {
        var credential = await HttpContext.Credentials();
        await accounts.Revoke(credential, null, ct);
        if (credential.Channel == "web") Response.Cookies.Delete(Api.Cookie, CookieOptions);
        return NoContent();
    }
}
