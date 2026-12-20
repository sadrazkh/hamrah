using System.Net;
using System.Net.Http.Json;
using Hamrah.Contracts;
using Hamrah.Host.Controllers;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class SpeechTests
{
    private sealed class Stub : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            Calls++;
            Assert.Equal("example.invalid", req.RequestUri!.Host);
            Assert.IsType<MultipartFormDataContent>(req.Content);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                { Content = JsonContent.Create(new { text = "  سلام " }) });
        }
    }

    [Fact]
    public async Task OnlyValidApprovedVoiceGoesToConfiguredProvider()
    {
        var stub = new Stub();
        using var client = new HttpClient(stub);
        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var clip = new VoiceClip("example.invalid", true, "fa-IR", "wav", "RIFF0000WAVE"u8.ToArray());
        await Assert.ThrowsAsync<ApiFault>(() => new SpeechGateway(client, config).Read(clip, default));
        config["Speech:Enabled"] = "true";
        config["Speech:Model"] = config["Speech:Key"] = "synthetic";
        config["Speech:Endpoint"] = "https://example.invalid/v1/audio/transcriptions";
        var service = new SpeechGateway(client, config);
        foreach (var bad in new[] { clip with { Provider = "different" }, clip with { AllowExternalProcessing = false },
            clip with { Audio = new byte[180001] }, clip with { Format = "mp4" }, clip with { Locale = "xx" } })
            await Assert.ThrowsAsync<ApiFault>(() => service.Read(bad, default));
        Assert.Equal(0, stub.Calls);
        Assert.Equal("سلام", await service.Read(clip, default));
        Assert.Equal(1, stub.Calls);
    }
}
