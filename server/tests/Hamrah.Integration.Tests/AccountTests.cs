using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed class Mailbox : IVerificationMail
    {
        public string Code { get; private set; } = "";
        public Task Send(string address, string purpose, string code, CancellationToken ct)
        {
            Code = code;
            return Task.CompletedTask;
        }
    }

    private readonly Mailbox mail = new();
    private readonly string address = $"{Guid.NewGuid():N}@example.invalid";
    private readonly string password = Guid.NewGuid().ToString();

    private async Task<T> Call<T>(Func<IAccounts, Task<T>> action)
    {
        await using var scope = root.CreateAsyncScope();
        return await action(scope.ServiceProvider.GetRequiredService<IAccounts>());
    }

    private Task Run(Func<IAccounts, Task> action) => Call(async accounts => { await action(accounts); return true; });

    private async Task Register()
    {
        await Run(a => a.Request(new(address, "register"), default));
        await Run(a => a.Complete(new(address, "register", mail.Code, password), default));
    }

    private Task<Issued> Login(string channel = "android") =>
        Call(a => a.Login(new(address, password, channel), default));

    private Task<Actor> Check(Issued issued) =>
        Call(a => a.Check(new(issued.Actor.Channel, issued.AccessToken), default));

    [Fact]
    public async Task VerifiedOwnerAndPasswordResetInvalidateOldProofs()
    {
        await Run(a => a.Request(new(address, "register"), default));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() =>
            Run(a => a.Complete(new(address, "recover", mail.Code, password), default)));
        await Run(a => a.Complete(new(address, "register", mail.Code, password), default));
        await Assert.ThrowsAsync<ApiFault>(() =>
            Run(a => a.Complete(new(address, "register", mail.Code, password), default)));
        var web = await Login("web");
        Assert.Null(web.RefreshToken);
        var workspace = Assert.Single((await Check(web)).WorkspaceIds);
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", workspace));
        var phone = await Login();
        await Run(a => a.Request(new(address, "recover"), default));
        var reset = new EmailCompletion(address, "recover", mail.Code, Guid.NewGuid().ToString());
        await Run(a => a.Complete(reset, default));
        await Assert.ThrowsAsync<ApiFault>(() => Run(a => a.Complete(reset, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
        await Assert.ThrowsAsync<ApiFault>(() => Check(web));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(phone.RefreshToken!, default)));
        var next = await Call(a => a.Login(new(address, reset.Password, "web"), default));
        Assert.Equal(web.Actor.UserId, next.Actor.UserId);
    }

    [Fact]
    public async Task RefreshRotationAndReplayRevokeOnlyOneFamily()
    {
        await Register();
        var original = await Login();
        var other = await Login();
        var next = await Call(a => a.Rotate(original.RefreshToken!, default));
        await Assert.ThrowsAsync<ApiFault>(() => Check(original));
        await Check(next);
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(original.RefreshToken!, default)));
        await Assert.ThrowsAsync<ApiFault>(() => Check(next));
        await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Rotate(next.RefreshToken!, default)));
        await Check(other);
    }

    [Fact]
    public async Task IdleExpiryDeviceRevocationStampAndLockoutAreEnforced()
    {
        await Register();
        var web = await Login("web");
        var android = await Login();
        var credential = new Credential("web", web.AccessToken);
        Assert.Equal(2, (await Call(a => a.Devices(credential, default))).Length);
        await Run(a => a.Revoke(credential, android.Actor.DeviceId, default));
        await Assert.ThrowsAsync<ApiFault>(() => Check(android));
        await Sql("UPDATE access.auth_session SET idle_until=now() WHERE id=$1", web.Actor.SessionId);
        await Assert.ThrowsAsync<ApiFault>(() => Check(web));
        var next = await Login();
        await Sql("UPDATE access.app_user SET security_stamp='changed' WHERE id=$1", web.Actor.UserId);
        await Assert.ThrowsAsync<ApiFault>(() => Check(next));
        for (var i = 0; i < 5; i++)
            await Assert.ThrowsAsync<ApiFault>(() => Call(a => a.Login(new(address, password + "x", "web"), default)));
        await Assert.ThrowsAsync<ApiFault>(() => Login());
    }
}
