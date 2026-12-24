using System.Net;
using System.Text.Json;
using Hamrah.Contracts;
using Hamrah.Host;
using Hamrah.Host.Controllers;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class SpeechFailureTests
{
    [Fact]
    public async Task CancellationWhileWaitingReleasesRequestWithoutRetry()
    {
        var stub = new DelayedHandler();
        using var client = new HttpClient(stub);
        using var caller = new CancellationTokenSource();
        var result = Gateway(client).Read(Clip(), caller.Token);
        await stub.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        caller.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => result.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(1, stub.Attempts);
        Assert.False(stub.Upload!.CanRead);
    }

    [Theory]
    [InlineData("unavailable", 503)]
    [InlineData("malformed", 503)]
    [InlineData("missing", 503)]
    [InlineData("wrong-type", 503)]
    [InlineData("empty", 422)]
    [InlineData("control", 422)]
    [InlineData("overlong", 422)]
    public async Task FailedProviderReleasesBothStreamsAndReturnsOnlySafeCodes(string scenario, int status)
    {
        var stub = new DelayedHandler();
        using var client = new HttpClient(stub);
        var result = Gateway(client).Read(Clip(), default);
        await stub.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var body = scenario switch
        {
            "malformed" => "{",
            "missing" => "{}",
            "wrong-type" => """{"text":42}""",
            "empty" => """{"text":"   "}""",
            "control" => JsonSerializer.Serialize(new { text = "a\u0001b" }),
            "overlong" => JsonSerializer.Serialize(new { text = new string('x', 2001) }),
            _ => "synthetic failure"
        };
        var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(body));
        stub.Reply.SetResult(new HttpResponseMessage(
            scenario == "unavailable" ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.OK)
        {
            Content = new StreamContent(stream)
        });
        var error = await Assert.ThrowsAsync<ApiFault>(() => result);
        Assert.Equal(status, error.Status);
        Assert.Equal(status == 503 ? "voice.unavailable" : "voice.rephrase", error.Code);
        Assert.Null(error.InnerException);
        Assert.Equal(1, stub.Attempts);
        Assert.False(stub.Upload!.CanRead);
        Assert.False(stream.CanRead);
    }

    private static VoiceClip Clip() => new("example.invalid", true, "en", "wav", "RIFF0000WAVE"u8.ToArray());

    private static SpeechGateway Gateway(HttpClient client)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        config["Speech:Enabled"] = "true";
        config["Speech:Model"] = config["Speech:Key"] = "synthetic";
        config["Speech:Endpoint"] = "https://example.invalid/transcribe";
        return new SpeechGateway(client, config);
    }

    private sealed class DelayedHandler : HttpMessageHandler
    {
        internal readonly TaskCompletionSource Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly TaskCompletionSource<HttpResponseMessage> Reply = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal int Attempts;
        internal Stream? Upload;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Attempts++;
            var form = Assert.IsType<MultipartFormDataContent>(request.Content);
            Upload = await form.First().ReadAsStreamAsync(ct);
            Started.SetResult();
            return await Reply.Task.WaitAsync(ct);
        }
    }
}
