using System.Security.Cryptography;
using Hamrah.Contracts;
using Hamrah.Workflows;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.WebUtilities;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/graphql")]
public sealed class QueriesController(RegisteredReads reads, IDataProtectionProvider protection) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Query(RegisteredQuery request, CancellationToken ct)
    {
        if (Request.QueryString.HasValue) throw ApiFault.Invalid;
        var protector = protection.CreateProtector("Hamrah.RegisteredReads.Cursor.v1");
        string Decode(string cursor)
        {
            try
            {
                var canonical = WebEncoders.Base64UrlEncode(WebEncoders.Base64UrlDecode(cursor));
                if (canonical != cursor) throw ApiFault.Invalid;
                return protector.Unprotect(cursor);
            }
            catch (Exception ex) when (ex is CryptographicException or FormatException)
            {
                throw ApiFault.Invalid;
            }
        }
        Credential credential;
        var auth = Request.Headers.Authorization.ToString();
        if (auth.StartsWith("Mini ", StringComparison.OrdinalIgnoreCase))
        {
            MiniController.RequireBot(HttpContext.RequestServices.GetRequiredService<IConfiguration>());
            if (Request.Cookies.ContainsKey(Api.Cookie) ||
                request.OperationName is not ("Today" or "ReviewSchedule" or "ReviewMoney")) throw ApiFault.Forbidden;
            credential = new("mini", auth[5..]);
        }
        else credential = await HttpContext.Credentials();
        var result = await reads.Execute(credential, request, text => protector.Protect(text), Decode, ct);
        // Keep selected null fields such as an unknown balance. Omit unselected fields in the projection.
        return new JsonResult(new { data = result });
    }
}
