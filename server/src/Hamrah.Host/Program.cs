using Hamrah.Host;
using Hamrah.Access;
using Hamrah.Persistence;
using Hamrah.Finance;
using Hamrah.Assistant;
using Hamrah.Planning;
using Hamrah.Sync;
using Hamrah.Workflows;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
var dsn = builder.Configuration.GetConnectionString("DefaultConnection") ?? builder.Configuration["DATABASE_DSN"];
if (string.IsNullOrWhiteSpace(dsn))
    throw new InvalidOperationException("Set ConnectionStrings__DefaultConnection or DATABASE_DSN.");
if (builder.Configuration["PORT"] is { } raw)
{
    if (!int.TryParse(raw, out var port) || port is < 1 or > 65535)
        throw new InvalidOperationException("Invalid PORT.");
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");
}

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddDatabase(dsn);
builder.Services.AddAccess();
builder.Services.AddSync();
builder.Services.AddPlanning();
builder.Services.AddAssistant();
builder.Services.AddFinance();
builder.Services.AddScoped<Hamrah.Workflows.Replication>();
builder.Services.AddScoped<CreateWorkspace>();
builder.AddApi();
builder.Services.AddScoped<GuestTransfer>();
builder.Services.AddHostedService<TrashSweeper>();
builder.Services.AddHostedService<GuestSweeper>();
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);

var app = builder.Build();
if (args is ["migrate"])
{
    await using var scope = app.Services.CreateAsyncScope();
    var modules = scope.ServiceProvider.GetServices<IParticipant>().OrderBy(x => x.Order);
    foreach (var module in modules)
        await module.Context.Database.MigrateAsync();
    return;
}

if (Directory.Exists(app.Environment.WebRootPath))
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
}
app.UseApi();
app.MapControllers();
await app.RunAsync();
