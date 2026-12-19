using Hamrah.Contracts;

namespace Hamrah.Host;

internal sealed class GuestSweeper(IServiceScopeFactory scopes, ILogger<GuestSweeper> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        do
        {
            try
            {
                await using var lifetime = scopes.CreateAsyncScope();
                await lifetime.ServiceProvider.GetRequiredService<IGuestStore>().Expire(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Guest expiry sweep failed ({Kind}), retrying next minute", e.GetType().Name);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
