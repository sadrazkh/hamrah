using System.Text.Json;
using Microsoft.AspNetCore.Builder;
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
    [InlineData("/mini", 404, "shell")]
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

    // Synthetic token in the shape Telegram uses. It belongs to no bot.
    private static readonly string bot = "1234567890:" + new string('x', 35);

    private Task<WebApplication> Embedded(string enabled = "true", string mini = "true", string? token = null) =>
        PipelineHost.Start("Production", new()
        {
            ["TrustedProxy"] = "127.0.0.1", ["Telegram:Enabled"] = enabled, ["Telegram:MiniEnabled"] = mini,
            ["Telegram:BotToken"] = token ?? bot
        }, root);

    [Fact]
    public async Task TheEmbeddedPageExistsOnlyAtItsExactPathAndOnlyTelegramWebMayFrameIt()
    {
        await using var app = await Embedded();
        var page = await Get(app.Urls.Single(), "/mini?tgWebAppStartParam=synthetic", https: true);
        Assert.Equal(200, (int)page.StatusCode);
        Assert.Equal("text/html", page.Content.Headers.ContentType?.MediaType);
        Assert.Contains("shell", await page.Content.ReadAsStringAsync());
        Assert.Equal("no-store", Header(page, "Cache-Control"));
        AssertSurface("mini", page);
        foreach (var (path, status) in new[] { ("/mini/", 404), ("/Mini", 404), ("/mini/index.html", 404), ("/", 200), ("/index.html", 200) })
        {
            var other = await Get(app.Urls.Single(), path, https: true);
            Assert.Equal(status, (int)other.StatusCode);
            AssertSurface("shell", other);
        }
        // The same gate decides without a restart, like the exchange behind the page.
        app.Configuration["Telegram:MiniEnabled"] = "false";
        Assert.Equal(404, (int)(await Get(app.Urls.Single(), "/mini", https: true)).StatusCode);
    }

    [Theory]
    [InlineData("false", "true", null)]
    [InlineData("true", "false", null)]
    [InlineData("true", "true", "")]
    [InlineData("true", "true", "not-a-bot-token-but-long-enough-to-look-like-one")]
    public async Task TheEmbeddedPageStaysAbsentUntilTheMiniAppIsFullyEnabled(string enabled, string mini, string? token)
    {
        await using var app = await Embedded(enabled, mini, token);
        var page = await Get(app.Urls.Single(), "/mini", https: true);
        Assert.Equal(404, (int)page.StatusCode);
        AssertSurface("shell", page);
    }

    [Fact]
    public async Task AnUntrustedPeerCannotPinTheOrigin()
    {
        await using var app = await PipelineHost.Start("Testing", new() { ["TrustedProxy"] = "10.0.0.0/8" }, root);
        Assert.Null(Header(await Get(app.Urls.Single(), "/", https: true), Hsts));
    }
}
