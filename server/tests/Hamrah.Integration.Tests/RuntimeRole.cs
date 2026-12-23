using Npgsql;

namespace Hamrah.Integration.Tests;

// Applies the shipped runtime-grants.sql to a login that owns nothing.
internal static class RuntimeRole
{
    internal static async Task<string> Apply(string ownerDsn, string role, string password)
    {
        await using var connection = new NpgsqlConnection(ownerDsn);
        await connection.OpenAsync();
        var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "runtime-grants.sql"));
        await using var command = new NpgsqlCommand(sql.Replace("hamrah_runtime", role), connection);
        await command.ExecuteNonQueryAsync();
        return Dsn(ownerDsn, role, password);
    }

    internal static async Task Create(string adminDsn, string role, string password)
    {
        await using var connection = new NpgsqlConnection(adminDsn);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand($"""
            DO $$ BEGIN
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='{role}') THEN CREATE ROLE {role}; END IF;
            END $$;
            ALTER ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '{password}';
            """, connection);
        await command.ExecuteNonQueryAsync();
    }

    internal static string Dsn(string dsn, string role, string password, string? database = null)
    {
        var builder = new NpgsqlConnectionStringBuilder(dsn) { Username = role, Password = password };
        if (database != null) builder.Database = database;
        return builder.ConnectionString;
    }
}
