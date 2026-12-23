using Hamrah.Contracts;

namespace Hamrah.Host;

internal sealed class SessionSweeper(IServiceScopeFactory scopes, ILogger<SessionSweeper> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        do
        {
            try
            {
                await using var lifetime = scopes.CreateAsyncScope();
                await lifetime.ServiceProvider.GetRequiredService<ISessionRetention>().Sweep(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Session sweep unavailable ({Kind}), retrying next hour", e.GetType().Name);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
