namespace Hamrah.Contracts;

public sealed class SessionLimits
{
    public int WebIdleMinutes { get; set; } = 30;
    public int WebHours { get; set; } = 12;
    public int AccessMinutes { get; set; } = 10;
    public int RefreshDays { get; set; } = 30;
    public int AndroidDays { get; set; } = 90;
    // How long an unanswered rotation may be repeated. Zero restores strict single use.
    public int RetryHours { get; set; } = 24;
    public bool Valid => WebHours is > 0 and <= 720 && WebIdleMinutes > 0 && WebIdleMinutes <= WebHours * 60
        && AndroidDays is > 0 and <= 365 && RefreshDays > 0 && RefreshDays <= AndroidDays
        && AccessMinutes is > 0 and <= 1440 && RetryHours is >= 0 and <= 168;
}

public sealed class ApiFault(int status, string code) : Exception(code)
{
    public int Status => status;
    public string Code => Message;
    public static ApiFault Invalid => new(400, "input.invalid");
    public static ApiFault Unauthorized => new(401, "access.denied");
    public static ApiFault Forbidden => new(403, "access.forbidden");
}

public sealed record EmailRequest(string Email, string Purpose);
public sealed record EmailCompletion(string Email, string Purpose, string Code, string Password);
public sealed record UsernameRegistration(string Username, string Password);
public sealed record SignIn(string? Email, string Password, string Channel, string? Username = null);
public sealed record Credential(string Channel, string Secret);
public sealed record Actor(Guid SessionId, Guid DeviceId, Guid UserId, string Channel,
    DateTimeOffset ExpiresAt, Guid[] WorkspaceIds);
public sealed record Issued(Actor Actor, string AccessToken, DateTimeOffset AccessExpiresAt, string? RefreshToken);
// LastUsedAt can lag the real last use by one access window on Android.
public sealed record Installation(Guid DeviceId, string Channel, DateTimeOffset CreatedAt, bool Current,
    DateTimeOffset? LastUsedAt = null);

public interface IVerificationMail
{
    Task Send(string address, string purpose, string code, CancellationToken ct);
}

public interface IAccounts
{
    Task Register(UsernameRegistration input, CancellationToken ct);
    Task Request(EmailRequest input, CancellationToken ct);
    Task Complete(EmailCompletion input, CancellationToken ct);
    Task<Issued> Login(SignIn input, CancellationToken ct);
    Task<Issued> Rotate(string token, CancellationToken ct, Guid? attempt = null);
    Task<Actor> Check(Credential credential, CancellationToken ct);
    Task<Installation[]> Devices(Credential credential, CancellationToken ct);
    Task Revoke(Credential credential, Guid? device, CancellationToken ct);
    Task<(Actor Actor, Guid Member)> Authorize(Credential credential, Guid workspace, CancellationToken ct);
}
