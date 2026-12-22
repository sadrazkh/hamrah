using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static string UndoCode() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

    [Fact]
    public async Task SuspensionRequiresExplicitOptInAndProofThenRevokesAllSessions()
    {
        await Register();
        var old = await Login();
        await using var app = await StartHost();
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false })
            { BaseAddress = new Uri(app.Urls.Single() + "/v1/auth/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var csrf = await http.GetAsync("csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        http.DefaultRequestHeaders.Add("Cookie", Cookie(csrf));
        http.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        var web = await http.PostAsJsonAsync("login", new { email = address, password, channel = "web" });
        web.EnsureSuccessStatusCode();
        http.DefaultRequestHeaders.Remove("Cookie");
        http.DefaultRequestHeaders.Add("Cookie", Cookie(csrf) + "; " + Cookie(web));
        async Task<bool> Capability()
        {
            var json = await http.GetFromJsonAsync<JsonElement>("../capabilities");
            return json.GetProperty("experimentalAccountSuspension").GetBoolean();
        }
        Assert.False(await Capability());
        var request = new CloseAccount(password, true, UndoCode());
        var undo = new CancelClosure(password, request.Code, Email: address);
        Task<HttpResponseMessage> Close(CloseAccount input) => http.PostAsJsonAsync("close", input);
        Task<HttpResponseMessage> Cancel(CancelClosure input) => http.PostAsJsonAsync("cancel-closure", input);
        Assert.Equal(HttpStatusCode.NotFound, (await Close(request)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Cancel(undo)).StatusCode);
        app.Configuration["Experimental:AccountSuspension"] = "true";
        Assert.True(await Capability());
        http.DefaultRequestHeaders.Remove("X-CSRF-Token");
        Assert.Equal(HttpStatusCode.Forbidden, (await Close(request)).StatusCode);
        http.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        Assert.Equal(HttpStatusCode.BadRequest, (await Close(request with { Confirm = false })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Close(request with { Password = password + "x" })).StatusCode);
        await Check(old);
        Assert.Equal(HttpStatusCode.Accepted, (await Close(request)).StatusCode);
        app.Configuration["Experimental:AccountSuspension"] = "false";
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("session")).StatusCode);
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => Check(old));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(old.RefreshToken!, default)));
        http.DefaultRequestHeaders.Remove("Cookie");
        http.DefaultRequestHeaders.Remove("X-CSRF-Token");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Cancel(undo with { Code = UndoCode() })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Cancel(undo with { Password = password + "x" })).StatusCode);
        var responses = await Task.WhenAll(Cancel(undo), Cancel(undo));
        var success = Assert.Single(responses, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.False(success.Headers.Contains("Set-Cookie"));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Unauthorized);
        await Assert.ThrowsAsync<ApiFault>(() => Check(old));
        Assert.Equal(old.Actor.WorkspaceIds, (await Login()).Actor.WorkspaceIds);
    }

    [Fact]
    public async Task UsernameSuspensionPreservesWorkspaceAndStopsCancellationAtDeadline()
    {
        var username = Guid.NewGuid().ToString("N");
        await Run(a => a.Register(new(username, password), default));
        Task<Issued> SignIn() => Call(a => a.Login(new(null, password, "android", username), default));
        async Task Suspend(Issued account, string code)
        {
            await using var scope = root.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<IAccountSuspension>().Suspend(
                new("android", account.AccessToken), new(password, true, code), default);
        }
        async Task Cancel(string code)
        {
            await using var scope = root.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<IAccountSuspension>()
                .Cancel(new(password, code, Username: username.ToUpperInvariant()), default);
        }
        var first = await SignIn();
        var code = UndoCode();
        await Suspend(first, code);
        await Assert.ThrowsAsync<ApiFault>(() => SignIn());
        await Cancel(code);
        var next = await SignIn();
        Assert.Equal(first.Actor.WorkspaceIds, next.Actor.WorkspaceIds);
        var later = UndoCode();
        await Suspend(next, later);
        await Assert.ThrowsAsync<ApiFault>(() => Cancel(code));
        await Sql("UPDATE access.app_user SET closed_at=now()-interval '30 days' WHERE id=$1", first.Actor.UserId);
        await Assert.ThrowsAsync<ApiFault>(() => Cancel(later));
        await Assert.ThrowsAsync<ApiFault>(() => SignIn());
        Assert.Empty(mail.Code);
    }
}
