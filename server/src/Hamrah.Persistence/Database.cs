using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Hamrah.Persistence;

public interface ICommitObserver
{
    void AfterCommit();
}

public interface IParticipant
{
    DbContext Context { get; }
    int Order { get; }
}

public static class Database
{
    public static IServiceCollection AddDatabase(this IServiceCollection services, string connectionString)
    {
        services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
        services.AddScoped(sp => sp.GetRequiredService<NpgsqlDataSource>().CreateConnection());
        services.AddScoped<ICommandTransaction, CommandTransaction>();
        services.AddScoped<IDatabaseStatus, Status>();
        return services;
    }

    public static void Register<T>(this IServiceCollection services, string schema) where T : DbContext, IParticipant
    {
        services.AddDbContext<T>((sp, options) => options.UseNpgsql(
            sp.GetRequiredService<NpgsqlConnection>(), pg =>
                pg.SetPostgresVersion(18, 0).MigrationsHistoryTable("__ef_migrations_history", schema)));
        services.AddScoped<IParticipant>(sp => sp.GetRequiredService<T>());
    }

    public static void UseColumnNames(this ModelBuilder builder)
    {
        foreach (var type in builder.Model.GetEntityTypes().Where(t => !t.IsOwned()))
            foreach (var property in type.GetProperties())
                property.SetColumnName(System.Text.Json.JsonNamingPolicy.SnakeCaseLower.ConvertName(property.Name));
    }
}

// One command per DI scope. Never retry part of a transaction or reuse tracked state after failure.
internal sealed class CommandTransaction(NpgsqlConnection connection, IEnumerable<IParticipant> participants,
    IEnumerable<ICommitObserver> observers)
    : ICommandTransaction
{
    private int used;

    public async Task Execute(Func<CancellationToken, Task> action, CancellationToken ct)
    {
        if (Interlocked.Exchange(ref used, 1) != 0)
            throw new InvalidOperationException("A new command requires a fresh scope.");
        var contexts = participants.OrderBy(x => x.Order).Select(x => x.Context).ToArray();
        if (contexts.Length == 0 || contexts.Any(c => !ReferenceEquals(c.Database.GetDbConnection(), connection)))
            throw new InvalidOperationException("Participants require a shared connection.");

        await connection.OpenAsync(ct);
        await using var tx = await connection.BeginTransactionAsync(ct);
        foreach (var context in contexts)
            await context.Database.UseTransactionAsync(tx, ct);

        await action(ct);
        foreach (var context in contexts)
        {
            if (!ReferenceEquals(context.Database.CurrentTransaction?.GetDbTransaction(), tx))
                throw new InvalidOperationException("Transaction changed.");
            await context.SaveChangesAsync(acceptAllChangesOnSuccess: false, ct);
        }
        await tx.CommitAsync(ct);
        foreach (var observer in observers) observer.AfterCommit();
        // Uncommitted transactions are rolled back by DisposeAsync on every failure path.
    }
}

internal sealed class Status(NpgsqlConnection connection, IEnumerable<IParticipant> participants) : IDatabaseStatus
{
    public async Task<bool> IsReady(CancellationToken ct)
    {
        await connection.OpenAsync(ct);
        if (connection.PostgreSqlVersion.Major != 18) return false;
        foreach (var part in participants)
        {
            var model = part.Context.Database;
            if (!model.GetMigrations().Any() || (await model.GetPendingMigrationsAsync(ct)).Any()) return false;
        }
        return true;
    }
}
