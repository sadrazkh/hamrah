using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Hamrah.Contracts;
using Npgsql;
using Xunit;

namespace Hamrah.Integration.Tests;

// Follows deploy/harbora-staging.md on an empty database: roles, migration, grants and the real host process.
public sealed class Installation : IAsyncLifetime
{
    private static readonly string suffix = Guid.NewGuid().ToString("N")[..10];
    private readonly string admin = Environment.GetEnvironmentVariable("HAMRAH_TEST_DATABASE")
        ?? throw new InvalidOperationException("Set HAMRAH_TEST_DATABASE to a dedicated PostgreSQL 18 database.");
    private readonly string database = "hamrah_test_" + suffix;
    private readonly string schemaRole = "hamrah_test_owner_" + suffix;
    private readonly string secret = Guid.NewGuid().ToString("N");
    private readonly string folder = Directory.CreateTempSubdirectory("hamrah-deployment-").FullName;
    private readonly ConcurrentQueue<string> output = new();
    private Process? host;

    internal string Role { get; } = "hamrah_test_runtime_" + suffix;
    internal string Owner => RuntimeRole.Dsn(admin, schemaRole, secret, database);
    internal string Runtime => RuntimeRole.Dsn(admin, Role, secret, database);
    internal string WebhookKey { get; } = Guid.NewGuid().ToString("N");
    internal string Origin { get; private set; } = "";
    internal string Log => string.Join('\n', output);
    internal string Problems => string.Join('\n', Regex.Matches(Log, @"^(warn|fail|crit): .*(\n +.*)*", RegexOptions.Multiline));
    internal HttpStatusCode Empty { get; private set; }
    internal HttpStatusCode Migrated { get; private set; }
    internal HttpStatusCode Granted { get; private set; }

    public async Task InitializeAsync()
    {
        if (new NpgsqlConnectionStringBuilder(admin).Database != "hamrah_test")
            throw new InvalidOperationException("Only a dedicated hamrah_test database is supported.");
        await RuntimeRole.Create(admin, schemaRole, secret);
        await RuntimeRole.Create(admin, Role, secret);
        await Execute(admin, $"CREATE DATABASE {database} OWNER {schemaRole}");
        await Execute(admin, $"REVOKE ALL ON DATABASE {database} FROM PUBLIC");
        await Execute(admin, $"GRANT CONNECT ON DATABASE {database} TO {Role}");
        host = Start(Runtime);
        for (var i = 0; Origin == "" && i < 600 && !host.HasExited; i++)
        {
            await Task.Delay(100);
            Origin = output.Select(line => line.Split("Now listening on: ")).FirstOrDefault(p => p.Length == 2)?[1].Trim() ?? "";
        }
        Assert.True(Origin != "", Log);
        Empty = await Ready();
        using (var migrate = Start(Owner, "migrate"))
        {
            await migrate.WaitForExitAsync().WaitAsync(TimeSpan.FromMinutes(3));
            Assert.True(migrate.ExitCode == 0, Log);
        }
        Migrated = await Ready();
        await Apply();
        Granted = await Ready();
    }

    public async Task DisposeAsync()
    {
        if (host is { HasExited: false }) host.Kill(entireProcessTree: true);
        host?.WaitForExit();
        host?.Dispose();
        NpgsqlConnection.ClearAllPools();
        await Execute(admin, $"DROP DATABASE IF EXISTS {database} WITH (FORCE)");
        foreach (var role in new[] { Role, schemaRole }) await Execute(admin, $"DROP ROLE IF EXISTS {role}");
        Directory.Delete(folder, recursive: true);
    }

    internal static async Task<object?> Execute(string dsn, string sql, params object[] values)
    {
        await using var connection = new NpgsqlConnection(dsn);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var value in values) command.Parameters.Add(new NpgsqlParameter { Value = value });
        return await command.ExecuteScalarAsync();
    }

    internal Task Apply() => RuntimeRole.Apply(Owner, Role, secret);

    internal bool LogsSecrets() => Log.Contains(secret) || Log.Contains(WebhookKey);

    private async Task<HttpStatusCode> Ready()
    {
        using var http = new HttpClient();
        return (await http.GetAsync(Origin + "/health/ready")).StatusCode;
    }

    private Process Start(string dsn, params string[] arguments)
    {
        var info = new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet",
            [Path.Combine(AppContext.BaseDirectory, "Hamrah.Host.dll"), .. arguments])
        {
            WorkingDirectory = folder, RedirectStandardOutput = true, RedirectStandardError = true,
            UseShellExecute = false, CreateNoWindow = true
        };
        info.Environment.Remove("PORT");
        info.Environment.Remove("ConnectionStrings__DefaultConnection");
        foreach (var (name, value) in new Dictionary<string, string>
        {
            ["ASPNETCORE_ENVIRONMENT"] = "Production", ["ASPNETCORE_URLS"] = "http://127.0.0.1:0",
            ["DATABASE_DSN"] = dsn, ["TrustedProxy"] = "127.0.0.1", ["KeyRingPath"] = Path.Combine(folder, "keys"),
            ["Telegram__Enabled"] = "true", ["Telegram__Username"] = "example_bot", ["Telegram__WebhookSecret"] = WebhookKey
        }) info.Environment[name] = value;
        var process = Process.Start(info)!;
        process.OutputDataReceived += (_, line) => { if (line.Data != null) output.Enqueue(line.Data); };
        process.ErrorDataReceived += (_, line) => { if (line.Data != null) output.Enqueue(line.Data); };
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        return process;
    }
}

public sealed class DeploymentTests(Installation site) : IClassFixture<Installation>
{
    private const string Zone = "Asia/Tehran";
    private const string When = "2026-12-17T22:00:00Z";
    // Tables the running host must not touch at all.
    private const string Private = "access.closure_work access.identity access.passkey access.user_claim " +
        "access.user_token finance.erasure_scope";

    [Fact]
    public void ReadinessOpensOnlyAfterMigrationAndGrants()
    {
        Assert.Equal(HttpStatusCode.ServiceUnavailable, site.Empty);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, site.Migrated);
        Assert.Equal(HttpStatusCode.NoContent, site.Granted);
    }

    [Fact]
    public async Task MainFlowsWorkThroughTheRuntimeRole()
    {
        using var http = new HttpClient { BaseAddress = new Uri(site.Origin + "/v1/") };
        http.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        async Task<JsonElement> Post(string path, object body, params (string Name, string Value)[] headers)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, body.GetType()) };
            foreach (var (name, value) in headers) request.Headers.Add(name, value);
            var response = await http.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, $"{path} {response.StatusCode} {await response.Content.ReadAsStringAsync()}\n{site.Problems}");
            var text = await response.Content.ReadAsStringAsync();
            return text == "" ? default : JsonSerializer.Deserialize<JsonElement>(text);
        }
        var username = "First_" + Guid.NewGuid().ToString("N")[..16];
        var password = "Synthetic-" + Guid.NewGuid().ToString("N");
        await Post("auth/register", new { username, password });
        var login = await Post("auth/login", new { username, password, channel = "android" });
        var space = login.GetProperty("workspaceIds")[0].GetGuid();
        // The first reply counts as lost. Repeating the same rotation retires its undelivered pair.
        var attempt = ("X-Rotation-Id", Guid.NewGuid().ToString());
        var refresh = new { refreshToken = login.GetProperty("refreshToken").GetString() };
        await Post("auth/refresh", refresh, attempt);
        var renewed = await Post("auth/refresh", refresh, attempt);
        http.DefaultRequestHeaders.Authorization = new("Bearer", renewed.GetProperty("accessToken").GetString());

        async Task<JsonElement> Snapshot() => await http.GetFromJsonAsync<JsonElement>("sync/snapshot?workspaceId=" + space);
        var start = await Snapshot();
        var epoch = start.GetProperty("epoch").GetGuid();
        var cursor = start.GetProperty("finalCursor").GetString();
        async Task<JsonElement> Push(string type, object payload, Guid? id = null, string? version = null)
        {
            var command = new Command(Guid.CreateVersion7(), id ?? Guid.NewGuid(), type, version,
                JsonSerializer.SerializeToElement(payload, Wire.Options));
            var result = (await Post("sync/push", new Push(1, space, epoch, [command]))).GetProperty("results")[0];
            if (result.GetProperty("status").GetString() == "needsConfirmation")
            {
                var warning = result.GetProperty("warning").Deserialize<BalanceWarning>(Wire.Options)!;
                command = command with { OperationId = Guid.CreateVersion7(), Warnings = [warning] };
                result = (await Post("sync/push", new Push(1, space, epoch, [command]))).GetProperty("results")[0];
            }
            Assert.True(result.GetProperty("status").GetString() == "accepted", $"{type} {result}\n{site.Problems}");
            return result;
        }
        async Task<(Guid Id, Guid Reference)> Account(string kind, string? opening = null)
        {
            var id = Guid.NewGuid();
            var result = await Push("CreateAccount", new { name = kind, kind, currency = "IRR", openingAmount = opening,
                openingDate = opening == null ? null : "2026-01-01" }, id);
            return (id, result.GetProperty("resultIds").EnumerateArray().Last().GetGuid());
        }
        var cash = await Account("bank", "100000");
        var food = await Account("expense");
        var task = await Push("CreateTask", new { title = "Call Maya", dueDate = "2026-12-20", dueTime = "10:30", timeZone = Zone });
        await Push("SetOccurrenceState", new { state = "done", changedAt = When }, task.GetProperty("resultIds")[1].GetGuid(), "1");
        await Push("RecordExpense", new { accountId = cash.Id, categoryId = food.Reference, amount = "2500",
            currency = "IRR", occurredAt = When, timeZone = Zone });
        var plan = Guid.NewGuid();
        await Push("ScheduleDues", new { kind = "check", title = "Test", first = "2028-02-29", count = "1",
            missing = "last", amount = "200", currency = "IRR" }, plan);
        await Push("SettleDue", new { accountId = cash.Id, categoryId = food.Reference, occurredAt = When,
            timeZone = Zone, amount = "200", currency = "IRR" }, plan, "1");
        var capture = Guid.NewGuid();
        await Push("CaptureText", new { text = "Spent 250 on coffee. Call Sara tomorrow at 9 am.", locale = "en",
            capturedAt = When, timeZone = Zone, allowExternalProcessing = false }, capture);
        var rows = (await Snapshot()).GetProperty("records").EnumerateArray().ToArray();
        var draft = rows.Single(row => row.GetProperty("kind").GetString() == "draft_item" &&
            row.GetProperty("value").GetProperty("intent").GetString() == "CreateTask");
        // The approval binds the reviewed calendar, which the earlier task already created.
        var calendar = rows.Single(row => row.GetProperty("kind").GetString() == "calendar_state");
        static string? Text(JsonElement row, string name) => row.GetProperty(name).GetString();
        await Push("ConfirmDraftItems", new
        {
            items = new[] { new { itemId = Text(draft, "id"), version = Text(draft, "version") } },
            targets = new[] { new { kind = "calendar_state", id = Text(calendar, "id"), version = Text(calendar, "version") } }
        }, capture, "1");

        // Two pages, so the second acknowledgement updates the stored cursor instead of creating it.
        var kinds = new HashSet<string?>();
        foreach (var limit in new[] { 2, 50 })
        {
            var page = await http.GetFromJsonAsync<JsonElement>($"sync/changes?workspaceId={space}&limit={limit}&cursor={cursor}");
            foreach (var batch in page.GetProperty("batches").EnumerateArray())
                foreach (var change in batch.GetProperty("changes").EnumerateArray()) kinds.Add(change.GetProperty("kind").GetString());
            cursor = page.GetProperty("nextCursor").GetString();
            await Post("sync/ack", new { workspaceId = space, epoch, cursor });
        }
        Assert.Superset(new HashSet<string?> { "ledger_account", "task", "occurrence", "entry", "posting", "due_slot", "draft_use" }, kinds);

        // The bot and its message are synthetic. Proofs live in access.telegram_pair.
        var nonce = (await Post("telegram/start", new { })).GetProperty("nonce").GetString();
        using var bot = new HttpClient { BaseAddress = http.BaseAddress };
        bot.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        bot.DefaultRequestHeaders.Add("X-Telegram-Bot-Api-Secret-Token", site.WebhookKey);
        var id = Random.Shared.NextInt64(10000000000, 20000000000);
        var reply = await bot.PostAsJsonAsync("telegram/webhook", new { message = new { text = "/start " + nonce,
            from = new { id, is_bot = false }, chat = new { type = "private", id } } });
        var code = (await reply.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("text").GetString()!.Split('\n')[^1];
        await Post("telegram/confirm", new { subject = id.ToString(), code, password });
        await Post("telegram/disconnect", new { subject = id.ToString(), password });
        await Post("auth/logout", new { });
        Assert.False(site.LogsSecrets());
    }

    [Fact]
    public async Task RuntimeRoleHoldsOnlyListedPrivilegesEvenAfterAStaleGrant()
    {
        await Installation.Execute(site.Owner, $"GRANT INSERT ON finance.entry TO {site.Role}");
        await Installation.Execute(site.Owner, $"GRANT UPDATE (role) ON access.membership TO {site.Role}");
        await site.Apply();
        const string schemas = "('access','planning','finance','assistant','sync')";
        // Add every new table to runtime-grants.sql, or to Private when the host must not touch it.
        Assert.Equal(Private, await Installation.Execute(site.Owner, $"""
            SELECT string_agg(schemaname||'.'||tablename, ' ' ORDER BY schemaname, tablename) FROM pg_tables
            WHERE schemaname IN {schemas}
              AND NOT has_any_column_privilege($1::name, format('%I.%I', schemaname, tablename), 'SELECT,INSERT,UPDATE')
              AND NOT has_table_privilege($1::name, format('%I.%I', schemaname, tablename), 'DELETE')
            """, site.Role));
        Assert.Equal("finance.post_document", await Installation.Execute(site.Owner, $"""
            SELECT string_agg(n.nspname||'.'||p.proname, ' ') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname IN {schemas} AND p.prorettype<>'trigger'::regtype AND has_function_privilege($1::name, p.oid, 'EXECUTE')
            """, site.Role));
        Assert.Equal(0L, await Installation.Execute(site.Owner, $"""
            SELECT (SELECT count(*) FROM pg_shdepend d JOIN pg_roles r ON r.oid=d.refobjid WHERE r.rolname=$1 AND d.deptype='o')
              + (SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=$1)
              + (SELECT count(*) FROM pg_roles WHERE rolname=$1 AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication))
              + (SELECT count(*) FROM pg_tables WHERE schemaname IN {schemas}
                   AND has_table_privilege($1::name, format('%I.%I', schemaname, tablename), 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))
            """, site.Role));
        foreach (var statement in new[]
        {
            "INSERT INTO finance.entry DEFAULT VALUES", "UPDATE finance.posting SET line_no=1", "DELETE FROM finance.entry",
            "UPDATE sync.receipt SET digest=''", "DELETE FROM sync.action_history", "TRUNCATE sync.change_batch",
            "UPDATE access.membership SET role='owner'", "DELETE FROM access.app_user", "SELECT * FROM access.closure_work",
            "SELECT finance.erase_workspace(NULL,NULL,NULL)", "SELECT access.permit_erasure(NULL,NULL,NULL)",
            "ALTER TABLE planning.task ADD COLUMN extra int", "CREATE TABLE access.extra (id int)",
            "CREATE TABLE public.extra (id int)", "CREATE SCHEMA extra", "CREATE TEMP TABLE extra (id int)"
        })
        {
            var error = await Assert.ThrowsAsync<PostgresException>(() => Installation.Execute(site.Runtime, statement));
            Assert.True(error.SqlState == PostgresErrorCodes.InsufficientPrivilege, statement + " " + error.Message);
        }
    }
}
