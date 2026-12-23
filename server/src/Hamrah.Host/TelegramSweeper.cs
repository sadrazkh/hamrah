using Hamrah.Contracts;

namespace Hamrah.Host;

// Runs whether or not the bot is enabled, so switching it off never strands expired state.
internal sealed class TelegramSweeper(IServiceScopeFactory scopes, ILogger<TelegramSweeper> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        do
        {
            try
            {
                await using var lifetime = scopes.CreateAsyncScope();
                await lifetime.ServiceProvider.GetRequiredService<ITelegramRetention>().Sweep(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Telegram expiry sweep failed ({Kind}), retrying next minute", e.GetType().Name);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
