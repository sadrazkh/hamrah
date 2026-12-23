using Hamrah.Access;
using Hamrah.Contracts;
using Hamrah.Persistence;
using Hamrah.Finance;
using Hamrah.Assistant;
using Hamrah.Planning;
using Hamrah.Sync;
using Hamrah.Workflows;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests : IAsyncLifetime
{
    private readonly ServiceProvider root;
    private readonly string dsn;
    // Services under test connect as the deployed runtime role. Migrations and assertions stay with the owner.
    private const string RuntimeName = "hamrah_test_runtime";
    private static readonly string runtimePassword = Guid.NewGuid().ToString("N");
    private static bool granted;
    private readonly string runtime;

    public DatabaseTests()
    {
        dsn = Environment.GetEnvironmentVariable("HAMRAH_TEST_DATABASE")
            ?? throw new InvalidOperationException("Set HAMRAH_TEST_DATABASE to a dedicated PostgreSQL 18 database.");
        if (new NpgsqlConnectionStringBuilder(dsn).Database != "hamrah_test")
            throw new InvalidOperationException("Only a dedicated hamrah_test database is supported.");
        runtime = RuntimeRole.Dsn(dsn, RuntimeName, runtimePassword);
        root = Services(runtime);
    }

    private ServiceProvider Services(string connection)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddDatabase(connection);
        services.AddAccess();
        services.AddSingleton<IClosureJournal>(journal);
        services.AddSingleton<IVerificationMail>(mail);
        services.AddSync();
        services.AddPlanning();
        services.AddAssistant();
        services.AddFinance();
        services.AddScoped<Hamrah.Workflows.Replication>();
        services.AddScoped<CreateWorkspace>();
        return services.BuildServiceProvider(validateScopes: true);
    }

    public async Task InitializeAsync()
    {
        await using var owner = Services(dsn);
        await using var scope = owner.CreateAsyncScope();
        var modules = scope.ServiceProvider.GetServices<IParticipant>().OrderBy(x => x.Order).ToArray();
        Assert.Equal(5, modules.Length);
        foreach (var part in modules)
        {
            var database = part.Context.Database;
            if (!(await database.GetAppliedMigrationsAsync()).Any())
                await database.GetService<IMigrator>().MigrateAsync(database.GetMigrations().First());
            await database.MigrateAsync();
            Assert.Empty(await database.GetPendingMigrationsAsync());
            Assert.False(database.HasPendingModelChanges());
        }
        if (granted) return;
        await RuntimeRole.Create(dsn, RuntimeName, runtimePassword);
        await RuntimeRole.Apply(dsn, RuntimeName, runtimePassword);
        granted = true;
    }

    public Task DisposeAsync() => root.DisposeAsync().AsTask();

    // Each assertion opens an independent connection, with no tracked entities from the command.
    private async Task<object?> Sql(string sql, params object[] values)
    {
        await using var connection = new NpgsqlConnection(dsn);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var value in values) command.Parameters.Add(new NpgsqlParameter { Value = value });
        return await command.ExecuteScalarAsync();
    }

    private async Task<Guid> User(string? email = null)
    {
        var id = Guid.CreateVersion7();
        await Sql("""
            INSERT INTO access.app_user
            (id,display_name,locale,state,created_at,user_name,normalized_user_name,normalized_email,
             security_stamp,concurrency_stamp,email_confirmed,phone_number_confirmed,two_factor_enabled,
             lockout_enabled,access_failed_count)
            VALUES ($1,'Test','fa-IR','active',now(),$2,$2,nullif($3,''),
                    gen_random_uuid()::text,gen_random_uuid()::text,false,false,false,true,0)
            """, id, id.ToString(), email ?? "");
        return id;
    }

    [Fact]
    public async Task SchemaUpgradeAndReadiness()
    {
        await using var scope = root.CreateAsyncScope();
        Assert.True(await scope.ServiceProvider.GetRequiredService<IDatabaseStatus>().IsReady(default));
        Assert.Equal("jsonb", await Sql("""
            SELECT data_type FROM information_schema.columns
            WHERE table_schema='access' AND table_name='passkey' AND column_name='data'
            """));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='local'"));
    }

    [Fact]
    public async Task MultipleNullEmailsButOneNormalizedAddress()
    {
        await User();
        await User();
        var address = $"{Guid.NewGuid():N}@EXAMPLE.INVALID";
        await User(address);
        var error = await Assert.ThrowsAsync<PostgresException>(() => User(address));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, error.SqlState);
    }

    [Fact]
    public async Task WorkspaceHasExactlyOneOwnerAndHead()
    {
        var user = await User();
        await using var scope = root.CreateAsyncScope();
        var result = await scope.ServiceProvider.GetRequiredService<CreateWorkspace>()
            .Execute(user, "Sample", "fa-IR", default);
        Assert.Equal(1L, await Sql("""
            SELECT count(*) FROM access.membership m JOIN sync.sync_head h USING(workspace_id)
            WHERE m.workspace_id=$1 AND m.user_id=$2 AND m.role='owner' AND m.state='active'
            AND h.epoch=$3 AND h.revision=0 AND h.min_revision=0
            """, result.WorkspaceId, user, result.Epoch));
        foreach (var query in new[] {
            "DELETE FROM access.membership WHERE workspace_id=$1",
            "DELETE FROM sync.sync_head WHERE workspace_id=$1" })
        {
            var error = await Assert.ThrowsAsync<PostgresException>(() => Sql(query, result.WorkspaceId));
            Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        }
    }

    [Fact]
    public async Task DuplicateHeadRollsBackAlreadyFlushedOwner()
    {
        var data = new NewWorkspace(Guid.CreateVersion7(), await User(), "Atomic", "en", DateTimeOffset.UtcNow);
        await using var scope = root.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        await Assert.ThrowsAsync<DbUpdateException>(() =>
            sp.GetRequiredService<ICommandTransaction>().Execute(async ct =>
            {
                var parts = sp.GetServices<IParticipant>().Select(x => x.Context.Database).ToArray();
                Assert.All(parts, p => Assert.Same(parts[0].GetDbConnection(), p.GetDbConnection()));
                Assert.All(parts, p => Assert.Same(parts[0].CurrentTransaction!.GetDbTransaction(), p.CurrentTransaction!.GetDbTransaction()));
                await sp.GetRequiredService<IAccessCommands>().AddPersonalSpace(data, ct);
                var sync = sp.GetRequiredService<ISyncCommands>();
                // Flush and detach to provoke a real database collision even with the EF alternate key.
                sync.Start(data, Guid.CreateVersion7());
                foreach (var part in sp.GetServices<IParticipant>().OrderBy(x => x.Order))
                {
                    await part.Context.SaveChangesAsync(ct);
                    part.Context.ChangeTracker.Clear();
                }
                sync.Start(data, Guid.CreateVersion7());
            }, default));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.workspace WHERE id=$1", data.Id));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM access.membership WHERE workspace_id=$1", data.Id));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM sync.sync_head WHERE workspace_id=$1", data.Id));
    }

    [Fact]
    public async Task DeviceAndSessionCannotCrossUsersAndAreRevokedTogether()
    {
        var user = await User();
        var other = await User();
        var device = Guid.CreateVersion7();
        await Sql("""
            INSERT INTO access.device (id,user_id,platform,label,created_at)
            VALUES ($1,$2,'android','sample',now())
            """, device, user);
        const string insert = """
            INSERT INTO access.auth_session (id,user_id,device_id,channel,stamp_digest,created_at,expires_at)
            VALUES (uuidv7(),$1,$2,'android',decode(repeat('00',32),'hex'),now(),now()+interval '1 hour')
            """;
        var denied = await Assert.ThrowsAsync<PostgresException>(() => Sql(insert, other, device));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, denied.SqlState);
        await Sql(insert, user, device);
        foreach (var actor in new[] { other, user, user })
        {
            await using var scope = root.CreateAsyncScope();
            var sp = scope.ServiceProvider;
            await sp.GetRequiredService<ICommandTransaction>().Execute(
                ct => sp.GetRequiredService<IAccessCommands>().RevokeDevice(actor, device, ct), default);
            Assert.Equal(actor == user, await Sql("""
                SELECT d.revoked_at IS NOT NULL AND d.revoked_at=s.revoked_at
                FROM access.device d JOIN access.auth_session s ON s.device_id=d.id WHERE d.id=$1
                """, device));
        }
    }
}
