using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class TelegramVoiceConsentTests
{
    private sealed record Selection(string Clip, int Generation, string Binding, string Provider, int Expires);
    private enum Phase { Empty, Offered, Sent, Preview }

    private sealed class Fixture
    {
        public int Now { get; set; }
        public string? Binding { get; set; } = "owner-1";
        public bool IsPrivate { get; set; } = true;
        public string Provider { get; set; } = "fake";
        public int Dispatches { get; private set; }
        public Phase State { get; private set; }
        public Selection? Current { get; private set; }
        private int generation;
        private string? preview;

        public Selection? Offer(string clip)
        {
            Clear();
            if (!IsPrivate || Binding is null) return null;
            State = Phase.Offered;
            return Current = new(clip, ++generation, Binding, Provider, Now + 5);
        }

        public void Check()
        {
            if (Current is { } item && (!IsPrivate || item.Binding != Binding ||
                item.Provider != Provider || Now >= item.Expires)) Clear();
        }

        private bool Active(Selection item, Phase phase)
        {
            Check();
            return item == Current && State == phase;
        }

        private void Clear()
        {
            Current = null;
            preview = null;
            State = Phase.Empty;
        }

        public void Cancel(Selection item)
        {
            if (item == Current) Clear();
        }

        public void Approve(Selection item)
        {
            if (!Active(item, Phase.Offered)) return;
            State = Phase.Sent;
            Dispatches++;
        }

        public void Complete(Selection item, string synthetic)
        {
            if (!Active(item, Phase.Sent)) return;
            preview = synthetic;
            State = Phase.Preview;
        }

        public string? Insert(Selection item, string edited)
        {
            if (!Active(item, Phase.Preview)) return null;
            var value = edited + preview;
            if (value.Length > 4000) return null;
            Clear();
            return value;
        }
    }

    [Fact]
    public void PrivateSelectionRequiresExplicitApprovalAndPreview()
    {
        var run = new Fixture { IsPrivate = false };
        Assert.Null(run.Offer("clip"));
        run.IsPrivate = true;
        run.Binding = null;
        Assert.Null(run.Offer("clip"));
        run.Binding = "owner";
        var item = Assert.IsType<Selection>(run.Offer("clip"));
        run.Complete(item, "unrequested");
        Assert.Equal(0, run.Dispatches);
        Assert.Null(run.Insert(item, ""));
        run.Approve(item);
        run.Approve(item);
        Assert.Equal(1, run.Dispatches);
        Assert.Null(run.Insert(item, ""));
        run.Complete(item, "draft");
        run.Complete(item, "late");
        Assert.Equal(Phase.Preview, run.State);
        Assert.Null(run.Insert(item, new string('x', 4000)));
        Assert.Equal("edited draft", run.Insert(item, "edited "));
        Assert.Null(run.Insert(item, "again"));
        Assert.Null(run.Current);
    }

    [Theory]
    [InlineData("unlink")]
    [InlineData("switch")]
    [InlineData("expire")]
    [InlineData("cancel")]
    [InlineData("replace")]
    [InlineData("public")]
    public void InterruptionInvalidatesEveryPhase(string cause)
    {
        foreach (var phase in new[] { Phase.Offered, Phase.Sent, Phase.Preview })
        {
            var run = new Fixture();
            var item = Assert.IsType<Selection>(run.Offer("clip"));
            if (phase != Phase.Offered) run.Approve(item);
            if (phase == Phase.Preview) run.Complete(item, "preview");
            switch (cause)
            {
                case "unlink": run.Binding = null; break;
                case "switch": run.Binding = "owner-2"; break;
                case "expire": run.Now = item.Expires; break;
                case "cancel": run.Cancel(item); break;
                case "replace": run.Provider = "replacement"; break;
                case "public": run.IsPrivate = false; break;
            }
            run.Check();
            Assert.Null(run.Current);
            run.Approve(item);
            run.Complete(item, "late");
            Assert.Null(run.Insert(item, ""));
            Assert.Equal(Phase.Empty, run.State);
            Assert.Equal(phase == Phase.Offered ? 0 : 1, run.Dispatches);
        }
    }

    [Fact]
    public void ReselectingTheSameClipRequiresNewConsent()
    {
        var run = new Fixture();
        var old = Assert.IsType<Selection>(run.Offer("same"));
        run.Approve(old);
        var next = Assert.IsType<Selection>(run.Offer("same"));
        run.Approve(old);
        run.Cancel(old);
        Assert.Equal(Phase.Offered, run.State);
        run.Approve(next);
        run.Complete(old, "stale");
        Assert.Null(run.Insert(next, ""));
        run.Complete(next, "fresh");
        Assert.Null(run.Insert(old, ""));
        Assert.Equal("fresh", run.Insert(next, ""));
        Assert.Equal(2, run.Dispatches);
    }
}
