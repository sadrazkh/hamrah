namespace Hamrah.Host;

// The browser contract is tests/fixtures/web-headers.json. The production bundle runs under the same values.
internal static class SecurityHeaders
{
    private const string Sealed = "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    private const string Shell = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; " +
        "img-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; " + Sealed;
    private const string Api = "default-src 'none'; " + Sealed;

    internal static void UseSecurityHeaders(this WebApplication app)
    {
        // Emitted for HTTPS requests only, after the trusted proxy has restored the scheme.
        app.UseHsts();
        app.Use((context, next) =>
        {
            var path = context.Request.Path;
            var api = path.StartsWithSegments("/v1") || path.StartsWithSegments("/hubs") || path.StartsWithSegments("/health");
            var headers = context.Response.Headers;
            headers.ContentSecurityPolicy = api ? Api : Shell;
            headers.XContentTypeOptions = "nosniff";
            headers["Referrer-Policy"] = "no-referrer";
            headers.XFrameOptions = "DENY";
            return next();
        });
    }
}
