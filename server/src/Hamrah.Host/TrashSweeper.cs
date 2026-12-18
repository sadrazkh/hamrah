using Hamrah.Contracts;

namespace Hamrah.Host;

internal sealed class TrashSweeper(IServiceScopeFactory scopes, ILogger<TrashSweeper> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        do
        {
            try
            {
                await using var lifetime = scopes.CreateAsyncScope();
                var cleanup = lifetime.ServiceProvider.GetRequiredService<ITrashRetention>();
                await cleanup.Sweep(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Task trash sweep unavailable ({Kind}), retrying next hour", e.GetType().Name);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
