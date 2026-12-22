using Hamrah.Access;
using Hamrah.Assistant;
using Hamrah.Finance;
using Hamrah.Planning;
using Hamrah.Sync;
using Npgsql;

namespace Hamrah.Host;

// Explicit test composition only. No hosted service, configuration switch or HTTP route.
public sealed class ErasureWorker(IServiceScopeFactory scopes)
{
    private static IClosureErasure Access(IServiceProvider services)
    {
        if (services.GetRequiredService<NpgsqlConnection>().Database != "hamrah_test")
            throw new InvalidOperationException("Erasure is restricted to the disposable test database.");
        return services.GetRequiredService<IClosureErasure>();
    }

    public async Task<int> Sweep(int limit, CancellationToken ct)
    {
        if (limit is < 1 or > 100) throw new ArgumentOutOfRangeException(nameof(limit));
        await using var scan = scopes.CreateAsyncScope();
        var due = await Access(scan.ServiceProvider).Due(limit, ct);
        var count = 0;
        foreach (var (principal, cycle) in due)
        {
            ct.ThrowIfCancellationRequested();
            if (await RunOne(principal, cycle, ct)) count++;
        }
        return count;
    }

    public async Task<bool> RunOne(Guid principal, Guid cycle, CancellationToken ct)
    {
        if (principal == Guid.Empty || cycle == Guid.Empty) return false;
        ct.ThrowIfCancellationRequested();
        await using var work = scopes.CreateAsyncScope();
        var services = work.ServiceProvider;
        var access = Access(services);
        var erased = await access.Purge(principal, cycle, async (spaces, token) =>
        {
            foreach (var space in spaces.Order())
            {
                await services.GetRequiredService<ISyncErasure>().Erase(principal, cycle, space, token);
                await services.GetRequiredService<IAssistantErasure>().Erase(principal, cycle, space, token);
                await services.GetRequiredService<IPlanningErasure>().Erase(principal, cycle, space, token);
                await services.GetRequiredService<IFinanceErasure>().Erase(principal, cycle, space, token);
            }
        }, ct);
        if (!erased) return false;

        // A crash here leaves a pending operation. Never use tracked entities as evidence.
        await using var verify = scopes.CreateAsyncScope();
        var fresh = verify.ServiceProvider;
        return await Access(fresh).Verify(principal, cycle, async (spaces, token) =>
        {
            foreach (var space in spaces)
            {
                if (!await fresh.GetRequiredService<ISyncErasure>().IsEmpty(space, token) ||
                    !await fresh.GetRequiredService<IAssistantErasure>().IsEmpty(space, token) ||
                    !await fresh.GetRequiredService<IPlanningErasure>().IsEmpty(space, token) ||
                    !await fresh.GetRequiredService<IFinanceErasure>().IsEmpty(space, token))
                    throw new InvalidOperationException("Erasure verification incomplete.");
            }
        }, ct);
    }
}
