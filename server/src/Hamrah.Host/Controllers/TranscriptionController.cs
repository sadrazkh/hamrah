using Hamrah.Contracts;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Hamrah.Host.Controllers;

public sealed record VoiceClip(string Provider, bool AllowExternalProcessing, string Locale, string Format, byte[] Audio);

[ApiController, Route("v1/assistant/transcribe"), EnableRateLimiting("accounts")]
public sealed class TranscriptionController(IAccounts accounts, SpeechGateway gateway) : ControllerBase
{
    [HttpGet]
    public async Task<object> Provider(CancellationToken ct)
    {
        await accounts.Check(await HttpContext.Credentials(), ct);
        return new { provider = gateway.Provider };
    }

    [HttpPost]
    public async Task<object> Transcribe(VoiceClip input, CancellationToken ct)
    {
        try
        {
            await accounts.Check(await HttpContext.Credentials(), ct);
            return new { text = await gateway.Read(input, ct) };
        }
        finally { if (input.Audio != null) Array.Clear(input.Audio); }
    }
}
