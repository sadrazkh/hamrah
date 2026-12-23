using Hamrah.Host.Controllers;

namespace Hamrah.Host;

// The browser contract is tests/fixtures/web-headers.json. The production bundle runs under the same values.
internal static class SecurityHeaders
{
    private const string Closed = "base-uri 'none'; form-action 'none'; frame-ancestors ";
    private const string Assets = "; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; " +
        "worker-src 'self'; manifest-src 'self'; " + Closed;
    private const string Shell = "default-src 'none'; script-src 'self'" + Assets + "'none'";
    private const string Api = "default-src 'none'; " + Closed + "'none'";
    // Only the embedded page may run Telegram's script and be framed, and only by Telegram Web.
    private const string Mini = "default-src 'none'; script-src 'self' https://telegram.org/js/telegram-web-app.js" +
        Assets + "https://web.telegram.org";

    internal static void UseSecurityHeaders(this WebApplication app)
    {
        // Emitted for HTTPS requests only, after the trusted proxy has restored the scheme.
        app.UseHsts();
        app.Use((context, next) =>
        {
            var path = context.Request.Path;
            var headers = context.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers["Referrer-Policy"] = "no-referrer";
            // Ordinal on purpose. The client recognizes this exact path only.
            if (path.Value == "/mini" && MiniController.FindBot(app.Configuration) != null)
            {
                headers.ContentSecurityPolicy = Mini;
                headers.CacheControl = "no-store";
                context.Request.Path = "/index.html";
                return next();
            }
            var api = path.StartsWithSegments("/v1") || path.StartsWithSegments("/hubs") || path.StartsWithSegments("/health");
            headers.ContentSecurityPolicy = api ? Api : Shell;
            headers.XFrameOptions = "DENY";
            return next();
        });
    }
}
