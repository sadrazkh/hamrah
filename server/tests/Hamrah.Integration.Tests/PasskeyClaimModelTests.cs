using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class PasskeyClaimModelTests
{
    private static readonly Binding Initial = new("owner-a", "stamp-a");

    [Fact]
    public async Task ExactlyOneSimultaneousClaimCanCommitOnce()
    {
        var model = new Ceremony(Initial, () => 10, expires: 20);
        using var gate = new Barrier(2);
        Task<bool> Attempt() => Task.Factory.StartNew(() =>
        {
            Assert.True(gate.SignalAndWait(TimeSpan.FromSeconds(10)));
            return model.Claim(Initial);
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);

        var claims = await Task.WhenAll(Attempt(), Attempt());
        Assert.Single(claims, won => won);
        Assert.True(model.Finish(Initial, Completion.Verified));
        Assert.False(model.Finish(Initial, Completion.Verified));
        Assert.False(model.Claim(Initial));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void VerificationFailureOrInterruptionConsumesClaim(bool interrupted)
    {
        var model = new Ceremony(Initial, () => 10, expires: 20);
        Assert.True(model.Claim(Initial));
        Assert.False(model.Finish(Initial, interrupted ? Completion.Interrupted : Completion.Failed));
        Assert.False(model.Claim(Initial));
        Assert.False(model.Finish(Initial, Completion.Verified));
    }

    [Fact]
    public void ExpiryIsExclusiveAtBothTransitions()
    {
        var now = 19;
        var pending = new Ceremony(Initial, () => now, expires: 20);
        var claimed = new Ceremony(Initial, () => now, expires: 20);
        Assert.False(pending.Finish(Initial, Completion.Verified));
        Assert.True(claimed.Claim(Initial));
        now = 20;
        Assert.False(pending.Claim(Initial));
        Assert.False(claimed.Finish(Initial, Completion.Verified));
    }

    [Theory]
    [InlineData("owner-b", "stamp-a")]
    [InlineData("owner-a", "stamp-b")]
    public void BindingIsRecheckedBeforeCommit(string owner, string stamp)
    {
        var model = new Ceremony(Initial, () => 10, expires: 20);
        var other = new Binding(owner, stamp);
        Assert.False(model.Claim(other));
        Assert.True(model.Claim(Initial));
        Assert.False(model.Finish(other, Completion.Verified));
        Assert.False(model.Finish(Initial, Completion.Verified));
        Assert.False(model.Claim(Initial));
    }

    private sealed record Binding(string Owner, string Stamp);
    private enum Completion { Verified, Failed, Interrupted }
    private enum Stage { Pending, Claimed, Consumed }

    private sealed class Ceremony(Binding issued, Func<int> clock, int expires)
    {
        private readonly object sync = new();
        private Stage stage = Stage.Pending;

        public bool Claim(Binding current)
        {
            lock (sync)
            {
                if (stage != Stage.Pending || current != issued || clock() >= expires) return false;
                stage = Stage.Claimed;
                return true;
            }
        }

        public bool Finish(Binding current, Completion outcome)
        {
            lock (sync)
            {
                if (stage != Stage.Claimed) return false;
                stage = Stage.Consumed;
                return outcome == Completion.Verified && current == issued && clock() < expires;
            }
        }
    }
}
