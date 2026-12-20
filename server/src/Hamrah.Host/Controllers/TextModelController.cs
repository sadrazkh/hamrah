using Hamrah.Assistant;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

[ApiController, Route("v1/assistant/suggest"), EnableRateLimiting("accounts")]
public sealed class TextModelController(IAccounts accounts, TextModel model) : ControllerBase
{
    [HttpGet]
    public async Task<object> Provider(CancellationToken ct)
    {
        await accounts.Check(await HttpContext.Credentials(), ct);
        return new { provider = model.Provider };
    }

    [HttpPost]
    public async Task<object> Suggest(SuggestText input, CancellationToken ct)
    {
        await accounts.Check(await HttpContext.Credentials(), ct);
        return new { text = await model.Suggest(input, ct) };
    }
}
