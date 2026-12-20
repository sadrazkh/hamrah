namespace Hamrah.Contracts;

public sealed record TelegramState(string? Subject, bool Linked);
public sealed record TelegramProof(string Subject, string Code, string Password);
public sealed record TelegramDisconnect(string Subject, string Password);
public interface ITelegram
{
    Task<TelegramState> Status(Credential credential, CancellationToken ct);
    Task<string> Start(Credential credential, CancellationToken ct);
    Task<string?> Claim(string nonce, long subject, CancellationToken ct);
    Task Confirm(Credential credential, TelegramProof proof, CancellationToken ct);
    Task Disconnect(Credential credential, TelegramDisconnect input, CancellationToken ct);
}
