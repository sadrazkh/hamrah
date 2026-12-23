using Xunit;

namespace Hamrah.Integration.Tests;

public sealed class SyntheticIssuerTests
{
    private static readonly Notice Start = new("fixture", "event-1", "A", 1, Kind.Purchase, 20);
    private static readonly Notice Renewal = new("fixture", "event-2", "A", 2, Kind.Renew, 30);
    private static readonly Notice Refund = new("fixture", "event-3", "A", 3, Kind.Refund);

    [Fact]
    public void CancellationPreservesTheFinitePeriodIncludingItsStart()
    {
        var now = 9;
        var model = new Replay(() => now);
        model.Receive(Start);
        model.Receive(Start);
        model.Receive(new("fixture", "cancel", "A", 2, Kind.CancelRenewal));
        Assert.Equal(Result.Inactive, model.Check("A"));
        foreach (var instant in new[] { 10, 19 })
        {
            now = instant;
            Assert.Equal(Result.Eligible, model.Check("A"));
        }
        now = 20;
        Assert.Equal(Result.Inactive, model.Check("A"));
    }

    [Fact]
    public void EquivalentOrdersAndDelayedRenewalsCannotUndoRefund()
    {
        foreach (var events in new[] {
            new[] { Start, Renewal, Refund }, new[] { Start, Refund, Renewal },
            new[] { Renewal, Start, Refund }, new[] { Renewal, Refund, Start },
            new[] { Refund, Start, Renewal }, new[] { Refund, Renewal, Start }
        })
        {
            var model = new Replay(() => 25);
            foreach (var notice in events) model.Receive(notice);
            model.Receive(Renewal);
            Assert.Equal(Result.Revoked, model.Check("A"));
        }
    }

    [Fact]
    public void MissingPredecessorRequiresReconciliationUntilItArrives()
    {
        var model = new Replay(() => 25);
        model.Receive(Renewal);
        Assert.Equal(Result.Reconcile, model.Check("A"));
        model.Receive(Start);
        Assert.Equal(Result.Eligible, model.Check("A"));
    }

    [Fact]
    public void ConflictingKeyOrAmbiguousRefundBlocksFurtherWork()
    {
        foreach (var conflict in new[] {
            Start with { End = 40 },
            Renewal with { Kind = Kind.PartialRefund },
            Renewal with { Sequence = 1 }
        })
        {
            var model = new Replay(() => 15);
            model.Receive(Start);
            model.Receive(conflict);
            model.Receive(Start);
            Assert.Equal(Result.Reconcile, model.Check("A"));
        }
    }

    [Fact]
    public void IssuerKeysAreScopedAndOwnerChangesCannotTransferEligibility()
    {
        var model = new Replay(() => 15);
        model.Receive(Start);
        Assert.Equal(Result.Inactive, model.Check("B"));
        model.Receive(Start with { Issuer = "second", Owner = "C" });
        model.Receive(Start with { Owner = "B" });
        Assert.Equal(Result.Reconcile, model.Check("A"));
        Assert.Equal(Result.Reconcile, model.Check("B"));
        Assert.Equal(Result.Eligible, model.Check("C"));
    }

    [Fact]
    public void RestoreRequiresBothIndependentChecksEvenAfterDuplicateDelivery()
    {
        var model = new Replay(() => 15);
        model.Receive(Start);
        Assert.Equal(Result.Eligible, model.Check("A"));
        model.Restore();
        model.Receive(Start);
        Assert.Equal(Result.Reconcile, model.Check("A"));
        model.VerifyIssuer("A");
        Assert.Equal(Result.Reconcile, model.Check("A"));
        model.VerifyClosure("B");
        Assert.Equal(Result.Reconcile, model.Check("A"));
        model.VerifyClosure("A");
        Assert.Equal(Result.Eligible, model.Check("A"));
        model.Restore();
        model.VerifyClosure("A");
        Assert.Equal(Result.Reconcile, model.Check("A"));
    }

    private enum Kind { Purchase, Renew, CancelRenewal, Refund, PartialRefund }
    private enum Result { Inactive, Eligible, Revoked, Reconcile }
    private sealed record Notice(string Issuer, string Key, string Owner, int Sequence, Kind Kind, int End = 0);

    // One synthetic subscription per owner. Sequence represents trusted issuer ordering.
    private sealed class Replay(Func<int> clock)
    {
        private readonly Dictionary<(string Issuer, string Key), Notice> events = [];
        private readonly HashSet<string> disputed = [];
        private readonly HashSet<string> issuerChecks = [];
        private readonly HashSet<string> closureChecks = [];
        private bool restored;

        public void Receive(Notice item)
        {
            var key = (item.Issuer, item.Key);
            if (events.TryAdd(key, item) || events[key] == item) return;
            disputed.Add(events[key].Owner);
            disputed.Add(item.Owner);
        }

        public void Restore()
        {
            restored = true;
            issuerChecks.Clear();
            closureChecks.Clear();
        }

        public void VerifyIssuer(string owner) => issuerChecks.Add(owner);
        public void VerifyClosure(string owner) => closureChecks.Add(owner);

        public Result Check(string owner)
        {
            if (disputed.Contains(owner) ||
                restored && !(issuerChecks.Contains(owner) && closureChecks.Contains(owner)))
                return Result.Reconcile;

            var periodEnd = 0;
            var expected = 1;
            foreach (var item in events.Values.Where(e => e.Owner == owner).OrderBy(e => e.Sequence))
            {
                if (item.Sequence != expected++ || item.Kind == Kind.PartialRefund) return Result.Reconcile;
                switch (item.Kind)
                {
                    case Kind.Purchase when item.Sequence == 1 && item.End > 10:
                    case Kind.Renew when periodEnd > 0 && item.End > periodEnd:
                        periodEnd = item.End;
                        break;
                    case Kind.Refund:
                        return Result.Revoked;
                    case Kind.CancelRenewal when periodEnd > 0:
                        break;
                    default:
                        return Result.Reconcile;
                }
            }
            var now = clock();
            return now >= 10 && now < periodEnd ? Result.Eligible : Result.Inactive;
        }
    }
}
