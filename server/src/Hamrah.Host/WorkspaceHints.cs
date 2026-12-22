using System.Globalization;
using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Hamrah.Host;

internal sealed record HintSubscription(Credential Key, Scope Baseline);

internal static class WorkspaceHints
{
    internal const string Path = "/hubs/v1/changes";

    internal static void MapHints(this WebApplication app)
    {
        app.UseWebSockets();
        app.Use(async (http, next) =>
        {
            if (http.GetEndpoint()?.Metadata.GetMetadata<HubMetadata>()?.HubType != typeof(ChangesHub))
            {
                await next();
                return;
            }

            var request = http.Request;
            if (!request.IsHttps || !http.WebSockets.IsWebSocketRequest ||
                request.Query.Count != 1 || !Guid.TryParseExact(request.Query["workspaceId"], "D", out var workspace))
                throw ApiFault.Forbidden;

            var key = await http.Credentials();
            var origin = request.Headers.Origin.ToString();
            if ((key.Channel == "web" || origin.Length != 0) &&
                !string.Equals(origin, "https://" + request.Host, StringComparison.OrdinalIgnoreCase))
                throw ApiFault.Forbidden;

            var scopes = http.RequestServices.GetRequiredService<IServiceScopeFactory>();
            var baseline = await Observe(scopes, key, workspace, http.RequestAborted);
            http.Features.Set(new HintSubscription(key, baseline));
            await next();
        });
        app.MapHub<ChangesHub>(Path, options => options.Transports = HttpTransportType.WebSockets)
            .RequireRateLimiting("sessionChecks");
    }

    // Use the ordinary locked access checks and stream owner. This passive observation
    // must never flush a web idle extension or commit maintenance from Open.
    internal static async Task<Scope> Observe(IServiceScopeFactory scopes, Credential key, Guid workspace,
        CancellationToken ct)
    {
        await using var lifetime = scopes.CreateAsyncScope();
        var services = lifetime.ServiceProvider;
        var connection = services.GetRequiredService<NpgsqlConnection>();
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        foreach (var participant in services.GetServices<IParticipant>())
            await participant.Context.Database.UseTransactionAsync(transaction, ct);

        var (actor, member) = await services.GetRequiredService<IAccounts>().Authorize(key, workspace, ct);
        var head = await services.GetRequiredService<IStream>().Open(workspace, member, actor.DeviceId, ct);
        await transaction.RollbackAsync(ct);
        return head;
    }
}

internal sealed class ChangesHub(IServiceScopeFactory scopes, IHubContext<ChangesHub> hub,
    ILogger<ChangesHub> logger) : Hub
{
    public override Task OnConnectedAsync()
    {
        var subscription = Context.GetHttpContext()?.Features.Get<HintSubscription>()
            ?? throw ApiFault.Forbidden;
        Context.Items[typeof(ChangesHub)] = Watch(Context, subscription, scopes, hub, logger);
        return Task.CompletedTask;
    }

    public override Task OnDisconnectedAsync(Exception? exception) =>
        Context.Items.TryGetValue(typeof(ChangesHub), out var running) && running is Task work
            ? work : Task.CompletedTask;

    private static async Task Watch(HubCallerContext caller, HintSubscription subscription,
        IServiceScopeFactory scopes, IHubContext<ChangesHub> hub, ILogger logger)
    {
        var ct = caller.ConnectionAborted;
        var last = subscription.Baseline;
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
            while (await timer.WaitForNextTickAsync(ct))
            {
                var current = await WorkspaceHints.Observe(scopes, subscription.Key, last.WorkspaceId, ct);
                if (current.MemberId != last.MemberId || current.DeviceId != last.DeviceId) break;
                if (current.Epoch == last.Epoch && current.Revision == last.Revision) continue;
                await hub.Clients.Client(caller.ConnectionId).SendAsync("WorkspaceChanged",
                    new { current.WorkspaceId, current.Epoch,
                        latestRevision = current.Revision.ToString(CultureInfo.InvariantCulture) }, ct);
                last = current;
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
        catch (ApiFault) { }
        catch (Exception error)
        {
            logger.LogWarning("Workspace observation stopped ({Kind})", error.GetType().Name);
        }
        caller.Abort();
    }
}
