using System.Net;
using System.Net.Mail;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Hamrah.Contracts;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;

namespace Hamrah.Host;

internal sealed class VerificationMail(IConfiguration config) : IVerificationMail
{
    public async Task Send(string address, string purpose, string code, CancellationToken ct)
    {
        if (config["Mail:Host"] is not { Length: > 0 } host || config["Mail:From"] is not { Length: > 0 } from)
            throw new ApiFault(503, "mail.unavailable");
        using var smtp = new SmtpClient(host, config.GetValue("Mail:Port", 587)) { EnableSsl = true };
        if (config["Mail:Username"] is { Length: > 0 } name)
            smtp.Credentials = new NetworkCredential(name, config["Mail:Password"]);
        using var message = new MailMessage(from, address, "Hamrah verification",
            $"Hamrah · {purpose}\n{code}\nValid for 15 minutes. Never share this code.\nاین کد را به کسی ندهید.");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        try { await smtp.SendMailAsync(message, timeout.Token); }
        catch (Exception) when (!ct.IsCancellationRequested) { throw new ApiFault(503, "mail.unavailable"); }
    }
}

public static class Api
{
    internal const string Cookie = "__Host-Hamrah";

    public static void AddApi(this WebApplicationBuilder builder)
    {
        var services = builder.Services;
        if (builder.Configuration.GetValue<bool>("Hints:Enabled")) services.AddSignalR();
        services.AddScoped<Hamrah.Workflows.RegisteredReads>();
        services.AddSingleton<IGuestReviews, GuestReviews>();
        services.AddSingleton<DeploymentSettings>();
        services.AddHttpClient<SpeechGateway>(c =>
        {
            c.Timeout = TimeSpan.FromSeconds(60);
            c.MaxResponseContentBufferSize = 32768;
        }).ConfigurePrimaryHttpMessageHandler(SpeechGateway.Handler).RemoveAllLoggers();
        // The default client logs print addresses, and a Telegram address contains the bot token.
        services.AddHttpClient<TelegramApi>(c =>
        {
            c.Timeout = TimeSpan.FromSeconds(30);
            c.MaxResponseContentBufferSize = 32768;
        }).ConfigurePrimaryHttpMessageHandler(SpeechGateway.Handler).RemoveAllLoggers();
        services.AddSingleton<VoiceQueue>();
        services.AddHostedService<VoiceWorker>();
        if (builder.Configuration["KeyRingPath"] is { Length: > 0 } path)
            services.AddDataProtection().SetApplicationName("Hamrah").PersistKeysToFileSystem(new DirectoryInfo(path));
        services.Configure<SessionLimits>(builder.Configuration.GetSection("Sessions"));
        services.AddSingleton<IVerificationMail, VerificationMail>();
        services.AddAntiforgery(o =>
        {
            o.HeaderName = "X-CSRF-Token";
            o.Cookie.Name = "__Host-Hamrah-Csrf";
            o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            o.Cookie.Path = "/";
            o.Cookie.SameSite = SameSiteMode.Strict;
        });
        services.AddRateLimiter(o =>
        {
            o.AddPolicy("accounts", context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
            // The browser validates its session before every connected action.
            o.AddPolicy("sessionChecks", context => RateLimitPartition.GetFixedWindowLimiter(
                "session:" + (context.Connection.RemoteIpAddress?.ToString() ?? "unknown"),
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
            o.OnRejected = (context, _) => throw new ApiFault(429, "access.rate_limited");
        });
        services.AddControllers().AddApplicationPart(typeof(Api).Assembly).AddJsonOptions(o =>
        {
            var json = o.JsonSerializerOptions;
            json.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
            json.PropertyNameCaseInsensitive = false;
            json.AllowDuplicateProperties = false;
            json.RespectRequiredConstructorParameters = true;
            json.RespectNullableAnnotations = true;
        }).ConfigureApiBehaviorOptions(o =>
        {
            o.SuppressMapClientErrors = true;
            o.InvalidModelStateResponseFactory = _ => throw ApiFault.Invalid;
        });
        builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 262144);
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.EntityFrameworkCore", LogLevel.Critical);
        // Trace prints action arguments, which carry passwords and recovery codes.
        builder.Logging.AddFilter("Microsoft.AspNetCore.Mvc.Infrastructure", LogLevel.Debug);
    }

    public static void UseApi(this WebApplication app)
    {
        var settings = app.Services.GetRequiredService<DeploymentSettings>();
        if (!settings.Ready)
            app.Logger.LogError("Deployment settings are incomplete. /health/ready stays 503 until they are fixed. {Problems}",
                string.Join(' ', settings.Problems));
        if (settings.FeatureProblems.Count > 0)
            app.Logger.LogError("Optional features stay off until their settings are fixed. The rest of the host works. {Problems}",
                string.Join(' ', settings.FeatureProblems));
        if (settings.TrustedProxies.Length > 0)
        {
            var options = new ForwardedHeadersOptions
            {
                ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto |
                    Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor
            };
            options.KnownIPNetworks.Clear();
            options.KnownProxies.Clear();
            foreach (var network in settings.TrustedProxies) options.KnownIPNetworks.Add(network);
            app.UseForwardedHeaders(options);
        }
        app.UseSecurityHeaders();
        if (Directory.Exists(app.Environment.WebRootPath))
        {
            app.UseDefaultFiles();
            app.UseStaticFiles();
        }
        app.UseRouting();
        app.Use(async (context, next) =>
        {
            if (!context.Request.Path.StartsWithSegments("/v1") &&
                !context.Request.Path.StartsWithSegments(WorkspaceHints.Path)) { await next(); return; }
            context.Response.Headers.CacheControl = "no-store";
            try
            {
                if (!context.Request.IsHttps) throw ApiFault.Forbidden;
                await next();
            }
            catch (Exception e) when (!context.Response.HasStarted && !context.RequestAborted.IsCancellationRequested)
            {
                var fault = e switch
                {
                    ApiFault f => f,
                    AntiforgeryValidationException => ApiFault.Forbidden,
                    BadHttpRequestException b => new ApiFault(b.StatusCode, "input.invalid"),
                    _ => new ApiFault(503, "service.unavailable")
                };
                if (fault.Status == 503)
                    app.Logger.LogError("Request {Trace} failed ({Kind})", context.TraceIdentifier, e.GetType().Name);
                context.Response.StatusCode = fault.Status;
                await context.Response.WriteAsJsonAsync(new { type = "about:blank", title = "Request failed",
                    status = fault.Status, code = fault.Code, traceId = context.TraceIdentifier },
                    options: null, contentType: "application/problem+json");
            }
        });
        app.UseRateLimiter();
        if (app.Configuration.GetValue<bool>("Hints:Enabled")) app.MapHints();
    }

    internal static async Task<Credential> Credentials(this HttpContext context)
    {
        var request = context.Request;
        var auth = request.Headers.Authorization.ToString();
        if (request.Cookies.TryGetValue(Cookie, out var cookie))
        {
            if (auth.Length > 0) throw ApiFault.Unauthorized;
            if (!HttpMethods.IsGet(request.Method)) await context.ValidateCsrf();
            return new("web", cookie);
        }
        if (!auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) throw ApiFault.Unauthorized;
        return new("android", auth[7..]);
    }

    internal static Task ValidateCsrf(this HttpContext context) =>
        context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context);
}
