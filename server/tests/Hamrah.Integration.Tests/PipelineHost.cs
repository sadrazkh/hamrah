using System.Collections.Concurrent;
using Hamrah.Access;
using Hamrah.Assistant;
using Hamrah.Contracts;
using Hamrah.Finance;
using Hamrah.Host;
using Hamrah.Persistence;
using Hamrah.Planning;
using Hamrah.Sync;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Hamrah.Integration.Tests;

// The real request pipeline with an unreachable database that always reports ready.
internal static class PipelineHost
{
    internal static async Task<WebApplication> Start(string environment, Dictionary<string, string?> settings,
        string? webRoot = null, ILoggerProvider? log = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
            { EnvironmentName = environment, WebRootPath = webRoot });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        if (log != null) builder.Logging.AddProvider(log);
        builder.Configuration.AddInMemoryCollection(settings);
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddDatabase("Host=127.0.0.1;Port=1;Username=unused;Password=never-log-this;Database=unused");
        builder.Services.AddAccess();
        builder.Services.AddSync();
        builder.Services.AddPlanning();
        builder.Services.AddAssistant();
        builder.Services.AddFinance();
        builder.Services.AddScoped<Hamrah.Workflows.Replication>();
        builder.AddApi();
        builder.Services.AddSingleton<IDatabaseStatus, Ready>();
        var app = builder.Build();
        app.UseApi();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }

    private sealed class Ready : IDatabaseStatus
    {
        public Task<bool> IsReady(CancellationToken ct) => Task.FromResult(true);
    }

    internal sealed class ErrorLog : ILoggerProvider, ILogger
    {
        private readonly ConcurrentQueue<string> errors = new();
        public string[] Errors => [.. errors];
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Error;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (IsEnabled(logLevel)) errors.Enqueue(formatter(state, exception) + exception);
        }
        public void Dispose() { }
    }
}
