using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Builder;
using Xunit;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private static async Task<ClientWebSocket> ConnectHints(WebApplication app, Credential key, Guid workspace,
        CancellationToken ct, string? origin = null)
    {
        var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("X-Forwarded-Proto", "https");
        if (origin != null) socket.Options.SetRequestHeader("Origin", origin);
        if (key.Channel == "web") socket.Options.SetRequestHeader("Cookie", "__Host-Hamrah=" + key.Secret);
        else socket.Options.SetRequestHeader("Authorization", "Bearer " + key.Secret);
        var endpoint = new UriBuilder(app.Urls.Single()) { Scheme = "ws", Path = "/hubs/v1/changes",
            Query = "workspaceId=" + workspace };
        try
        {
            await socket.ConnectAsync(endpoint.Uri, ct);
            await socket.SendAsync("{\"protocol\":\"json\",\"version\":1}\u001e"u8.ToArray(),
                WebSocketMessageType.Text, true, ct);
            Assert.Equal("{}", await ReadHintFrame(socket, ct));
            return socket;
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    private static async Task<string> ReadHintFrame(ClientWebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[4096];
        var length = 0;
        WebSocketReceiveResult result;
        do
        {
            result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer, length, buffer.Length - length), ct);
            if (result.MessageType == WebSocketMessageType.Close) return "closed";
            length += result.Count;
            Assert.InRange(length, 1, buffer.Length - 1);
        } while (!result.EndOfMessage);
        return Encoding.UTF8.GetString(buffer, 0, length).TrimEnd('\u001e');
    }

    private static async Task AssertHintsClosed(ClientWebSocket socket, CancellationToken ct)
    {
        try
        {
            var end = await ReadHintFrame(socket, ct);
            if (end != "closed") Assert.Equal(7, JsonSerializer.Deserialize<JsonElement>(end).GetProperty("type").GetInt32());
        }
        catch (WebSocketException error) when (error.WebSocketErrorCode == WebSocketError.ConnectionClosedPrematurely) { }
    }

    [Fact]
    public async Task WorkspaceHintsCoalesceCommittedChangesAndRejectRevokedReconnect()
    {
        var (key, space, epoch, _) = await StartStream();
        await using var app = await StartHost(hints: true);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = limit.Token;
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(app, key, Guid.NewGuid(), ct));
        using var socket = await ConnectHints(app, key, space, ct);
        // A rolled-back head must never produce a hint. Commit two revisions together
        // so the test is independent of the wall-clock phase of the observation loop.
        async Task WriteBatch(bool rollback)
        {
            await using var lifetime = root.CreateAsyncScope();
            var services = lifetime.ServiceProvider;
            await services.GetRequiredService<ICommandTransaction>().Execute(async token =>
            {
                var (actor, member) = await services.GetRequiredService<IAccounts>().Authorize(key, space, token);
                var stream = services.GetRequiredService<IStream>();
                var scope = await stream.Open(space, member, actor.DeviceId, token);
                for (var index = 0; index < 2; index++)
                {
                    var command = CreateTask();
                    var effect = await services.GetRequiredService<IPlanning>().Apply(space, command, token);
                    stream.Append(scope, command, effect);
                    scope = scope with { Revision = scope.Revision + 1 };
                }
                if (rollback) throw new OperationCanceledException();
            }, ct);
        }
        await Assert.ThrowsAsync<OperationCanceledException>(() => WriteBatch(true));
        Assert.Equal(0L, await Sql("SELECT revision FROM sync.sync_head WHERE workspace_id=$1", space));
        await WriteBatch(false);
        var frame = JsonSerializer.Deserialize<JsonElement>(await ReadHintFrame(socket, ct));
        Assert.Equal("WorkspaceChanged", frame.GetProperty("target").GetString());
        var hint = Assert.Single(frame.GetProperty("arguments").EnumerateArray());
        Assert.Equal(3, hint.EnumerateObject().Count());
        Assert.Equal(space, hint.GetProperty("workspaceId").GetGuid());
        Assert.Equal(epoch, hint.GetProperty("epoch").GetGuid());
        Assert.Equal("2", hint.GetProperty("latestRevision").GetString());
        await Run(a => a.Revoke(key, null, ct));
        var other = await Login();
        await Stream(r => r.Push(new("android", other.AccessToken), space, epoch, CreateTask(), ct));
        await AssertHintsClosed(socket, ct);
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(app, key, space, ct));
    }

    [Fact]
    public async Task WorkspaceHintsRequireOptInAndSameOriginAndPreserveIdleDeadline()
    {
        var (_, space, epoch, _) = await StartStream();
        var login = await Login("web");
        var key = new Credential("web", login.AccessToken);
        var id = login.Actor.SessionId;
        const string deadline = "SELECT idle_until FROM access.auth_session WHERE id=$1";
        var before = await Sql(deadline, id);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var ct = limit.Token;
        await using var disabled = await StartHost();
        static string Origin(WebApplication host) => host.Urls.Single().Replace("http://", "https://");
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(disabled, key, space, ct, Origin(disabled)));
        await using var app = await StartHost(hints: true);
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(app, key, space, ct));
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(app, key, space, ct, "https://example.invalid"));
        using var connection = await ConnectHints(app, key, space, ct, Origin(app));
        var writer = await Login();
        await Stream(r => r.Push(new("android", writer.AccessToken), space, epoch, CreateTask(), ct));
        Assert.Contains("WorkspaceChanged", await ReadHintFrame(connection, ct));
        Assert.Equal(before, await Sql(deadline, id));
        await connection.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", ct);
        using var resumed = await ConnectHints(app, key, space, ct, Origin(app));
        await Sql("UPDATE access.workspace SET archived_at=now() WHERE id=$1", space);
        await Sql("UPDATE access.membership SET state='ended',ended_at=now() WHERE workspace_id=$1", space);
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectHints(app, key, space, ct, Origin(app)));
        await AssertHintsClosed(resumed, ct);
    }
}
