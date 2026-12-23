using System.Text.Json;
using Xunit;

namespace Hamrah.Integration.Tests;

// The browser suite serves the production bundle with the same fixture.
public sealed class SecurityHeadersTests : IDisposable
{
    private const string Hsts = "Strict-Transport-Security";
    private static readonly Dictionary<string, Dictionary<string, string>> Expected =
        JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, string>>>(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "web-headers.json")))!;

    private readonly string root = Directory.CreateTempSubdirectory("hamrah-web-").FullName;

    public SecurityHeadersTests()
    {
        Directory.CreateDirectory(Path.Combine(root, "assets"));
        File.WriteAllText(Path.Combine(root, "index.html"), "<!doctype html><title>shell</title>");
        File.WriteAllText(Path.Combine(root, "sw.js"), "");
        File.WriteAllText(Path.Combine(root, "assets", "app.js"), "");
    }

    public void Dispose() => Directory.Delete(root, recursive: true);

    private static async Task<HttpResponseMessage> Get(string origin, string path, bool https)
    {
        using var http = new HttpClient();
        // HSTS deliberately ignores loopback names. Use a synthetic public host.
        http.DefaultRequestHeaders.Host = "hamrah.example.invalid";
        if (https) http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        return await http.GetAsync(origin + path);
    }

    private static string? Header(HttpResponseMessage response, string name) =>
        response.Headers.TryGetValues(name, out var values) ? string.Join("|", values) : null;

    private static void AssertSurface(string surface, HttpResponseMessage response)
    {
        foreach (var name in Expected.Values.SelectMany(headers => headers.Keys).Distinct())
            Assert.Equal(Expected[surface].GetValueOrDefault(name), Header(response, name));
    }

    [Theory]
    [InlineData("/", 200, "shell")]
    [InlineData("/index.html", 200, "shell")]
    [InlineData("/sw.js", 200, "shell")]
    [InlineData("/assets/app.js", 200, "shell")]
    [InlineData("/missing", 404, "shell")]
    [InlineData("/v1/auth/csrf", 200, "api")]
    [InlineData("/v1/auth/session", 401, "api")]
    [InlineData("/v1/missing", 404, "api")]
    [InlineData("/health/live", 204, "api")]
    [InlineData("/health/ready", 204, "api")]
    public async Task EveryResponseCarriesItsPolicyAndOnlyHttpsPinsTheOrigin(string path, int status, string surface)
    {
        await using var app = await PipelineHost.Start("Testing", new() { ["TrustedProxy"] = "127.0.0.1" }, root);
        var secure = await Get(app.Urls.Single(), path, https: true);
        Assert.Equal(status, (int)secure.StatusCode);
        AssertSurface(surface, secure);
        Assert.Equal("max-age=2592000", Header(secure, Hsts));
        var plain = await Get(app.Urls.Single(), path, https: false);
        AssertSurface(surface, plain);
        Assert.Null(Header(plain, Hsts));
    }

    [Fact]
    public async Task AnUntrustedPeerCannotPinTheOrigin()
    {
        await using var app = await PipelineHost.Start("Testing", new() { ["TrustedProxy"] = "10.0.0.0/8" }, root);
        Assert.Null(Header(await Get(app.Urls.Single(), "/", https: true), Hsts));
    }
}
