namespace Hamrah.Contracts;

public sealed record CloseAccount(string Password, bool Confirm, string Code);
public sealed record CancelClosure(string Password, string Code, string? Username = null, string? Email = null);

public interface IAccountSuspension
{
    Task Suspend(Credential credential, CloseAccount input, CancellationToken ct);
    Task Cancel(CancelClosure input, CancellationToken ct);
}
