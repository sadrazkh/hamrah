using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Access;
using Hamrah.Contracts;
using Hamrah.Host;
using Hamrah.Persistence;
using Hamrah.Finance;
using Hamrah.Assistant;
using Hamrah.Planning;
using Hamrah.Sync;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private async Task<WebApplication> StartHost(bool hints = false, bool enrollment = false,
        Action<WebApplicationBuilder>? setup = null)
    {
        var builder = enrollment
            ? WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" })
            : WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Configuration["TrustedProxy"] = "127.0.0.1";
        builder.Configuration["Hints:Enabled"] = hints.ToString();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddDatabase(runtime);
        builder.Services.AddAccess();
        builder.Services.AddSingleton<IClosureJournal>(journal);
        builder.Services.AddSync();
        builder.Services.AddPlanning();
        builder.Services.AddAssistant();
        builder.Services.AddFinance();
        builder.Services.AddScoped<Hamrah.Workflows.Replication>();
        builder.AddApi();
        builder.Services.AddScoped<Hamrah.Workflows.GuestTransfer>();
        builder.Services.AddSingleton<IVerificationMail>(mail);
        setup?.Invoke(builder);
        var app = builder.Build();
        app.UseApi();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }

    private static string Cookie(HttpResponseMessage response) =>
        response.Headers.GetValues("Set-Cookie").Single().Split(';')[0];

    [Fact]
    public async Task SessionChecksHaveAnIndependentBoundedBudget()
    {
        await using var app = await StartHost();
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false })
            { BaseAddress = new Uri(app.Urls.Single() + "/v1/auth/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        // Web checks the current session before acting on shared browser storage.
        // Reading it must not exhaust the account budget needed to sign in or out.
        for (var i = 0; i < 20; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("session")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await http.GetAsync("session")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("csrf")).StatusCode);
    }

    [Fact]
    public async Task BrowserTransportRequiresTlsAndAntiforgery()
    {
        await using var app = await StartHost();
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false })
            { BaseAddress = new Uri(app.Urls.Single() + "/v1/auth/") };
        Assert.Equal(HttpStatusCode.Forbidden, (await http.GetAsync("csrf")).StatusCode);
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var csrf = await http.GetAsync("csrf");
        csrf.EnsureSuccessStatusCode();
        var token = (await csrf.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        var cookie = Cookie(csrf);
        http.DefaultRequestHeaders.Add("Cookie", cookie);
        var request = new EmailRequest(address, "register");
        Assert.Equal(HttpStatusCode.Accepted, (await http.PostAsJsonAsync("email", request)).StatusCode);
        var proof = new EmailCompletion(address, "register", mail.Code, password);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync("complete", proof)).StatusCode);
        var login = new SignIn(address, password, "web");
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync("login", login)).StatusCode);
        http.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        var response = await http.PostAsJsonAsync("login", login);
        response.EnsureSuccessStatusCode();
        Assert.DoesNotContain("accessToken", await response.Content.ReadAsStringAsync());
        var header = response.Headers.GetValues("Set-Cookie").Single().ToLowerInvariant();
        Assert.Contains("secure", header);
        Assert.Contains("httponly", header);
        http.DefaultRequestHeaders.Remove("Cookie");
        http.DefaultRequestHeaders.Add("Cookie", cookie + "; " + Cookie(response));
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("session")).StatusCode);
        http.DefaultRequestHeaders.Remove("X-CSRF-Token");
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync("logout", new { })).StatusCode);
        http.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync("logout", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("session")).StatusCode);
    }
}
