namespace Hamrah.Contracts;

public interface ISessionRetention
{
    /// <summary>Deletes a bounded number of sessions that can never be used again, with their grants and devices.</summary>
    Task<int> Sweep(CancellationToken ct);
}
