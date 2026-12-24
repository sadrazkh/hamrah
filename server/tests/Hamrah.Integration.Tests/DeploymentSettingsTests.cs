using System.Net;
using Microsoft.AspNetCore.Builder;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class DeploymentSettingsTests : IDisposable
{
    private readonly string keys = Directory.CreateTempSubdirectory("hamrah-keys-").FullName;
    private readonly PipelineHost.ErrorLog log = new();

    public void Dispose() => Directory.Delete(keys, recursive: true);

    private Task<WebApplication> Start(string environment, string? proxy, string? ring) =>
        PipelineHost.Start(environment, new() { ["TrustedProxy"] = proxy, ["KeyRingPath"] = ring }, log: log);

    private static async Task<HttpStatusCode> Get(WebApplication app, string path, bool forwarded = false)
    {
        using var http = new HttpClient();
        if (forwarded) http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        return (await http.GetAsync(app.Urls.Single() + path)).StatusCode;
    }

    [Theory]
    [InlineData("Staging")]
    [InlineData("Production")]
    public async Task MissingSettingsKeepTheServiceOutOfRotationWithOneClearError(string environment)
    {
        await using var app = await Start(environment, null, null);
        Assert.Equal(HttpStatusCode.NoContent, await Get(app, "/health/live"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Get(app, "/health/ready"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Get(app, "/health/ready"));
        var error = Assert.Single(log.Errors);
        Assert.Contains("KeyRingPath", error);
        Assert.Contains("TrustedProxy", error);
        Assert.DoesNotContain("never-log-this", error);
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Testing")]
    public async Task LocalEnvironmentsStayReadyWithoutDeploymentSettings(string environment)
    {
        await using var app = await Start(environment, null, null);
        Assert.Equal(HttpStatusCode.NoContent, await Get(app, "/health/ready"));
        Assert.Empty(log.Errors);
    }

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("10.9.8.7, 127.0.0.1")]
    [InlineData("127.0.0.0/8")]
    [InlineData("fd00:1::/64,fd00:2::5,127.0.0.0/30")]
    public async Task ListedProxiesMayForwardTheOriginalScheme(string proxies)
    {
        await using var app = await Start("Staging", proxies, keys);
        Assert.Equal(HttpStatusCode.NoContent, await Get(app, "/health/ready"));
        Assert.Empty(log.Errors);
        Assert.Equal(HttpStatusCode.Forbidden, await Get(app, "/v1/auth/csrf"));
        Assert.Equal(HttpStatusCode.OK, await Get(app, "/v1/auth/csrf", forwarded: true));
        Assert.NotEmpty(Directory.GetFiles(keys, "key-*.xml"));
    }

    [Fact]
    public async Task AnUnlistedPeerCannotClaimHttps()
    {
        await using var app = await Start("Staging", "10.0.0.0/8,192.168.7.9", keys);
        Assert.Equal(HttpStatusCode.NoContent, await Get(app, "/health/ready"));
        Assert.Equal(HttpStatusCode.Forbidden, await Get(app, "/v1/auth/csrf", forwarded: true));
    }

    [Theory]
    [InlineData("synthetic-proxy.internal")]
    [InlineData("*")]
    [InlineData("127.1")]
    [InlineData("127.0.0.1;10.0.0.1")]
    [InlineData("127.0.0.1,")]
    [InlineData("127.0.0.1,nonsense")]
    [InlineData("127.0.0.1/8")] // Host bits set.
    [InlineData("127.0.0.0/33")]
    [InlineData("127.0.0.0/+8")]
    [InlineData("0.0.0.0")]
    [InlineData("0.0.0.0/0")]
    [InlineData("::/0")]
    [InlineData("::ffff:127.0.0.1")]
    [InlineData("fe80::1%3")]
    public async Task OneUnusableEntryDisablesTheWholeProxyList(string proxies)
    {
        await using var app = await Start("Staging", proxies, keys);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Get(app, "/health/ready"));
        Assert.Equal(HttpStatusCode.Forbidden, await Get(app, "/v1/auth/csrf", forwarded: true));
        var error = Assert.Single(log.Errors);
        Assert.Contains("TrustedProxy", error);
        Assert.DoesNotContain("KeyRingPath", error);
        Assert.DoesNotContain(proxies, error);
    }

    [Fact]
    public async Task AKeyRingThatCannotBeWrittenIsReportedBeforeTheFirstSignIn()
    {
        var file = Path.Combine(keys, "occupied");
        await File.WriteAllTextAsync(file, "");
        await using var app = await Start("Staging", "127.0.0.1", file);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Get(app, "/health/ready"));
        // Data protection adds its own startup error. Ours must name the setting and the remedy.
        Assert.Single(log.Errors, error => error.Contains("KeyRingPath") && error.Contains("volume"));
    }
}
