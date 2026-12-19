using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Hamrah.Access;
using Hamrah.Assistant;
using Hamrah.Contracts;
using Hamrah.Finance;
using Hamrah.Host;
using Hamrah.Persistence;
using Hamrah.Planning;
using Hamrah.Sync;
using Hamrah.Workflows;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Npgsql;

// Test-only composition root. Keep the synthetic mailbox outside the served tree.
var dsn = Environment.GetEnvironmentVariable("HAMRAH_TEST_DATABASE") ?? "";
if (new NpgsqlConnectionStringBuilder(dsn) is not { Database: "hamrah_test", Host: "127.0.0.1" })
    throw new InvalidOperationException("Use the disposable loopback hamrah_test database.");
var run = Guid.NewGuid().ToString("N");
var dir = Directory.CreateTempSubdirectory("hamrah-fixture-").FullName;
var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../web/dist"));
if (!File.Exists(Path.Combine(root, "index.html"))) throw new InvalidOperationException("Build web first.");

using var key = RSA.Create(2048);
var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
var names = new SubjectAlternativeNameBuilder();
names.AddIpAddress(IPAddress.Loopback);
names.AddDnsName("localhost");
request.CertificateExtensions.Add(names.Build());
using var ephemeral = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddHours(1));
// Schannel needs a named key container. The loader removes it on disposal.
using var certificate = X509CertificateLoader.LoadPkcs12(ephemeral.Export(X509ContentType.Pfx), null);
var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = root });
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0,
    endpoint => endpoint.UseHttps(certificate)));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddDatabase(dsn);
builder.Services.AddAccess();
builder.Services.AddPlanning();
builder.Services.AddFinance();
builder.Services.AddAssistant();
builder.Services.AddSync();
builder.Services.AddScoped<Replication>();
builder.Services.AddScoped<GuestTransfer>();
builder.AddApi();
builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
builder.Services.AddSingleton<IVerificationMail>(new FixtureMailbox(dir, run));
await using var app = builder.Build();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseApi();
app.MapControllers();
await using (var lifetime = app.Services.CreateAsyncScope())
{
    foreach (var module in lifetime.ServiceProvider.GetServices<IParticipant>().OrderBy(x => x.Order))
        await module.Context.Database.MigrateAsync();
}
await app.StartAsync();
var metadata = new { run, url = app.Urls.Single(), certificate = Convert.ToBase64String(certificate.RawData) };
await File.WriteAllTextAsync(Path.Combine(dir, "run.json"), System.Text.Json.JsonSerializer.Serialize(metadata));
Console.WriteLine($"HAMRAH_FIXTURE={dir}");
try
{
    using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(40));
    while (!deadline.IsCancellationRequested && !app.Lifetime.ApplicationStopping.IsCancellationRequested &&
           !File.Exists(Path.Combine(dir, "stop"))) await Task.Delay(400);
}
finally
{
    await app.StopAsync();
    foreach (var file in new[] { "web.code", "android.code", "run.json", "stop" })
        File.Delete(Path.Combine(dir, file));
    Directory.Delete(dir);
}

internal sealed class FixtureMailbox(string dir, string run) : IVerificationMail
{
    public Task Send(string address, string purpose, string code, CancellationToken ct)
    {
        foreach (var client in new[] { "web", "android" })
            if (address == $"{client}-{run}@example.invalid" && purpose == "register")
                return File.WriteAllTextAsync(Path.Combine(dir, client + ".code"), code, ct);
        throw ApiFault.Invalid;
    }
}
