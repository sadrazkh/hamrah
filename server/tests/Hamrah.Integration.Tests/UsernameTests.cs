using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hamrah.Contracts;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task UsernameRegistrationWithoutMailSupportsBothChannels()
    {
        await using var app = await StartHost();
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false })
            { BaseAddress = new Uri(app.Urls.Single() + "/v1/auth/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        var username = "Owner_" + Guid.NewGuid().ToString("N")[..26];
        foreach (var invalid in new[] { "ab", username + "x", "abc ", "abc-", "نام", address })
            Assert.Equal(HttpStatusCode.BadRequest,
                (await http.PostAsJsonAsync("register", new { username = invalid, password })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,
            (await http.PostAsJsonAsync("register", new { username, password = password[..14] })).StatusCode);
        var registrations = await Task.WhenAll(
            http.PostAsJsonAsync("register", new { username, password }),
            http.PostAsJsonAsync("register", new { username = username.ToUpperInvariant(), password }));
        var success = Assert.Single(registrations, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.False(success.Headers.Contains("Set-Cookie"));
        var duplicate = Assert.Single(registrations, r => r.StatusCode == HttpStatusCode.Conflict);
        Assert.Contains("username.unavailable", await duplicate.Content.ReadAsStringAsync());
        Assert.Empty(mail.Code);

        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("login",
            new { email = address, username, password, channel = "android" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,
            (await http.PostAsJsonAsync("login", new { password, channel = "android" })).StatusCode);
        var login = await http.PostAsJsonAsync("login",
            new { username = username.ToLowerInvariant(), password, channel = "android" });
        login.EnsureSuccessStatusCode();
        var phone = await login.Content.ReadFromJsonAsync<JsonElement>();
        var user = phone.GetProperty("userId").GetGuid();
        Assert.Equal(1L, await Sql("""
            SELECT count(*) FROM access.app_user WHERE id=$1 AND email IS NULL
            AND normalized_email IS NULL AND NOT email_confirmed
            """, user));
        var rotated = await Call(a => a.Rotate(phone.GetProperty("refreshToken").GetString()!, default));
        var workspace = Assert.Single((await Check(rotated)).WorkspaceIds);
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", workspace));

        var web = new { username, password, channel = "web" };
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync("login", web)).StatusCode);
        var csrf = await http.GetAsync("csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        http.DefaultRequestHeaders.Add("Cookie", Cookie(csrf));
        http.DefaultRequestHeaders.Add("X-CSRF-Token", token);
        var browser = await http.PostAsJsonAsync("login", web);
        browser.EnsureSuccessStatusCode();
        var actor = await browser.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(actor.TryGetProperty("accessToken", out _));
        Assert.Equal(workspace, actor.GetProperty("workspaceIds")[0].GetGuid());
        Assert.Equal(user, actor.GetProperty("userId").GetGuid());
    }

    [Fact]
    public async Task UsernameLockoutAndUnconfirmedEmailCannotBypassAccessChecks()
    {
        var username = Guid.NewGuid().ToString("N");
        await Run(a => a.Register(new(username, password), default));
        Task<Issued> SignInAs(string secret) => Call(a => a.Login(new(null, secret, "android", username), default));
        var issued = await SignInAs(password);
        for (var i = 0; i < 5; i++)
            await Assert.ThrowsAsync<ApiFault>(() => SignInAs(password + "x"));
        await Assert.ThrowsAsync<ApiFault>(() => SignInAs(password));
        await Sql("UPDATE access.app_user SET lockout_end=NULL, email=$2, normalized_email=upper($2) WHERE id=$1",
            issued.Actor.UserId, address);
        await Assert.ThrowsAsync<ApiFault>(() => SignInAs(password));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => Check(issued));
    }
}
