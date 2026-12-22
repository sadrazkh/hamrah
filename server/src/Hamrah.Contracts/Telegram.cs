namespace Hamrah.Contracts;

public sealed record TelegramState(string? Subject, bool Linked, bool Today = false, bool Drafts = false);
public sealed record TelegramConsent(string Subject, string Password, bool Enabled);
public sealed record TelegramOwner(Guid Workspace, Guid Member, string Zone, string Locale);
public sealed record TelegramDraftCard(Guid Token, Guid Item, string Version, string Intent, DateTimeOffset Expires,
    Guid Workspace = default, Guid Member = default, Guid Epoch = default, bool CanConfirm = false,
    TelegramReview? Review = null, TelegramChoice[]? Choices = null);
public sealed record TelegramReview(Guid Token, Command Command, Guid? Sibling,
    Guid? Acknowledge = null, Command? Retry = null);
public sealed record TelegramChoice(Guid Token, string Field, Guid Value);
public sealed record TelegramDraftSession(TelegramOwner Owner, TelegramDraftCard[] Cards);
public sealed record TelegramProof(string Subject, string Code, string Password);
public sealed record TelegramDisconnect(string Subject, string Password);
public sealed record MiniLaunch(string InitData);
public sealed record MiniAccess(Guid WorkspaceId, string AccessToken, DateTimeOffset ExpiresAt);
public sealed record TelegramEnrollment(string State, string? Offer = null, Guid? OwnerId = null,
    Guid? WorkspaceId = null, bool Replay = false);
public interface ITelegram
{
    Task<TelegramEnrollment?> Enroll(long botId, long subject, long update, long sent, string action,
        string? offer, string locale, CancellationToken ct);
    Task AttachTelegramLogin(long botId, long subject, long authDate, UsernameRegistration input, CancellationToken ct);
    Task<bool> CanReply(long botId, long subject, Guid ownerId, CancellationToken ct);
    Task<MiniAccess> ExchangeMini(long subject, long authDate, CancellationToken ct, long? botId = null);
    Task<TelegramState> Status(Credential credential, CancellationToken ct);
    Task SetToday(Credential credential, TelegramConsent consent, CancellationToken ct);
    Task<TelegramOwner?> TakeToday(long subject, long message, long sent, CancellationToken ct);
    Task SetDrafts(Credential credential, TelegramConsent consent, CancellationToken ct);
    Task<TelegramDraftSession?> TakeDraft(long subject, long message, long sent, CancellationToken ct);
    void StoreDraftCards(TelegramDraftCard[] cards);
    Task<string> Start(Credential credential, CancellationToken ct);
    Task<string?> Claim(string nonce, long subject, CancellationToken ct);
    Task Confirm(Credential credential, TelegramProof proof, CancellationToken ct);
    Task Disconnect(Credential credential, TelegramDisconnect input, CancellationToken ct);
}
