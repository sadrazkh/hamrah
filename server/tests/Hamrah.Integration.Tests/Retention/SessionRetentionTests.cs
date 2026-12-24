using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private async Task<int> SweepSessions()
    {
        await using var scope = root.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<ISessionRetention>().Sweep(default);
    }

    // Moves a session and its grants into the past. The absolute expiry must stay after creation.
    private Task Age(Issued issued, string idle, string absolute) => Sql($"""
        WITH s AS (UPDATE access.auth_session SET created_at=now()-interval '400 days',
            idle_until=now()+interval '{idle}', expires_at=now()+interval '{absolute}' WHERE id=$1 RETURNING device_id)
        UPDATE access.device SET created_at=now()-interval '400 days' WHERE id IN (SELECT device_id FROM s)
        """, issued.Actor.SessionId);

    private async Task<(long Sessions, long Grants, long Devices)> Rows(Issued issued) => (
        (long)(await Sql("SELECT count(*) FROM access.auth_session WHERE id=$1", issued.Actor.SessionId))!,
        (long)(await Sql("SELECT count(*) FROM access.refresh_grant WHERE session_id=$1", issued.Actor.SessionId))!,
        (long)(await Sql("SELECT count(*) FROM access.device WHERE id=$1", issued.Actor.DeviceId))!);

    [Fact]
    public async Task SessionSweepKeepsAUsedGrantThatALostReplyMayStillRepeat()
    {
        await Register();
        var original = await Login();
        var attempt = Guid.NewGuid();
        await Rotate(original, attempt);
        // The used grant passed its own deadline long ago, but its session lives and the retry is open.
        await Sql("""
            UPDATE access.refresh_grant SET expires_at=now()-interval '40 days', issued_at=now()-interval '70 days'
            WHERE session_id=$1 AND used_at IS NOT NULL
            """, original.Actor.SessionId);
        await SweepSessions();
        Assert.Equal((1L, 2L, 1L), await Rows(original));
        await Check(await Rotate(original, attempt));
    }

    [Fact]
    public async Task SessionSweepKeepsUsedGrantsSoThatLateReuseStillRevokesTheFamily()
    {
        await Register();
        var original = await Login();
        var next = await Rotate(original);
        var last = await Rotate(next);
        await Sql("UPDATE access.refresh_grant SET expires_at=now()-interval '40 days' WHERE session_id=$1 AND used_at IS NOT NULL",
            original.Actor.SessionId);
        await SweepSessions();
        await Check(last);
        await Denied(() => Rotate(original));
        Assert.True(await Revoked(original));
        await Denied(() => Check(last));
    }

    [Fact]
    public async Task SessionSweepRemovesOnlyFamiliesThatCanNeverBeUsedAgain()
    {
        await Register();
        var idle = await Login();
        await Rotate(idle);
        await Age(idle, "-2 days", "20 days");
        var ended = await Login();
        await Rotate(ended);
        await Age(ended, "-2 days", "-2 days");
        var browser = await Login("web");
        await Age(browser, "-2 days", "-2 days");
        var recent = await Login();
        await Age(recent, "-2 hours", "-2 hours");
        var revoked = await Login();
        await Run(a => a.Revoke(new("android", revoked.AccessToken), null, default));
        var live = await Login();
        Assert.True(await SweepSessions() >= 10);
        foreach (var gone in new[] { idle, ended, browser }) Assert.Equal((0L, 0L, 0L), await Rows(gone));
        foreach (var kept in new[] { recent, revoked, live }) Assert.Equal((1L, 1L, 1L), await Rows(kept));
        await Denied(() => Rotate(idle));
        await Check(await Rotate(live));
        Assert.Equal(0, await SweepSessions());
    }

    [Fact]
    public async Task SessionSweepWorksThroughALongFamilyInBoundedBatches()
    {
        await Register();
        var original = await Login();
        await Sql("""
            INSERT INTO access.refresh_grant (id, session_id, digest, issued_at, expires_at, used_at)
            SELECT gen_random_uuid(), $1, gen_random_uuid()::text, now()-interval '3 days', now()-interval '2 days', now()
            FROM generate_series(1,1200)
            """, original.Actor.SessionId);
        await Age(original, "-2 days", "-2 days");
        Assert.True(await SweepSessions() >= 1203);
        Assert.Equal((0L, 0L, 0L), await Rows(original));
    }
}
