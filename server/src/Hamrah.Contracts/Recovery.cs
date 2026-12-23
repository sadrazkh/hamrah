namespace Hamrah.Contracts;

// These carry secrets. Framework tracing prints action arguments, so they never print their values.
public sealed record PasswordChange(string CurrentPassword, string NewPassword)
{
    public override string ToString() => nameof(PasswordChange);
}

public sealed record RecoveryCodeRequest(string Password)
{
    public override string ToString() => nameof(RecoveryCodeRequest);
}

public sealed record PasswordRecovery(string Username, string Code, string NewPassword)
{
    public override string ToString() => nameof(PasswordRecovery);
}

public sealed record RecoveryCode(string Code, DateTimeOffset CreatedAt)
{
    public override string ToString() => nameof(RecoveryCode);
}

// CreatedAt is null when no unused code exists. Accounts with a verified email recover by email instead.
public sealed record RecoveryCodeStatus(bool Supported, DateTimeOffset? CreatedAt);

public interface IAccountRecovery
{
    Task ChangePassword(Credential credential, PasswordChange input, CancellationToken ct);
    Task<RecoveryCodeStatus> RecoveryStatus(Credential credential, CancellationToken ct);
    Task<RecoveryCode> CreateRecoveryCode(Credential credential, RecoveryCodeRequest input, CancellationToken ct);
    Task Recover(PasswordRecovery input, CancellationToken ct);
}
