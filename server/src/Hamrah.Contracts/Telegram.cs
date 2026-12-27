namespace Hamrah.Contracts;

public sealed record TelegramState(string? Subject, bool Linked, bool Today = false, bool Drafts = false);
public sealed record TelegramConsent(string Subject, string Password, bool Enabled);
public sealed record TelegramOwner(Guid Workspace, Guid Member, string Zone, string Locale);
public sealed record TelegramDraftCard(Guid Token, Guid Item, string Version, string Intent, DateTimeOffset Expires,
    Guid Workspace = default, Guid Member = default, Guid Epoch = default, bool CanConfirm = false,
    TelegramReview? Review = null, TelegramChoice[]? Choices = null, MiniReview? Embedded = null,
    TelegramIncome? Income = null)
{
    // Item is then the future ledger entry, so approving twice can never post twice. Income is null once it is posted.
    public bool IsIncome => Intent == "RecordIncome";
}
// Money received exists only on its card until the owner approves it, because clients in use label every draft of money
// as an expense.
public sealed record TelegramIncome(string Title, DateTimeOffset OccurredAt, string Zone, string? Amount,
    Guid? Account = null, Guid? Category = null);
public sealed record MiniReview(Guid Session, Command Command, Command? Retry = null);
public sealed record MiniCardSession(Guid Session, TelegramOwner Owner, DateTimeOffset Now, TelegramDraftCard[] Cards);
public interface IMiniRequest { Guid WorkspaceId { get; } }
public sealed record MiniWorkspace(Guid WorkspaceId) : IMiniRequest;
public sealed record MiniCapture(Guid WorkspaceId, string Text) : IMiniRequest;
public sealed record MiniDismiss(Guid WorkspaceId, Guid Card, string Version) : IMiniRequest;
public sealed record MiniSelection(Guid WorkspaceId, Guid Card, string Version) : IMiniRequest;
public sealed record MiniRevision(Guid WorkspaceId, Guid Card, string Version, string Field, string Value) : IMiniRequest;
public sealed record MiniApproval(Guid WorkspaceId, Guid OperationId, bool Confirm, bool Acknowledge) : IMiniRequest;
public sealed record MiniReceipt(Guid WorkspaceId, Guid OperationId) : IMiniRequest;
public sealed record TelegramReview(Guid Token, Command Command, Guid? Sibling,
    Guid? Acknowledge = null, Command? Retry = null);
public sealed record TelegramChoice(Guid Token, string Field, Guid Value);
public sealed record TelegramDraftSession(TelegramOwner Owner, TelegramDraftCard[] Cards);
public sealed record TelegramProof(string Subject, string Code, string Password);
public sealed record TelegramDisconnect(string Subject, string Password);
public sealed record MiniLaunch(string InitData);
public sealed record MiniAccess(Guid WorkspaceId, string AccessToken, DateTimeOffset ExpiresAt);
// A private voice message as Telegram describes it. The identifier opens the file for this bot only.
public sealed record VoiceFile(string Id, string UniqueId, int Seconds, int Bytes);
// State is offered, unsupported, limit, sent, stale, cancelled, ready or failed. Token authorizes the next command only.
public sealed record VoiceStep(string State, string Locale, string? Token = null, VoiceFile? File = null);
public sealed record TelegramEnrollment(string State, string? Offer = null, Guid? OwnerId = null,
    Guid? WorkspaceId = null, bool Replay = false);
public interface ITelegram
{
    Task<TelegramEnrollment?> Enroll(long botId, long subject, long update, long sent, string action,
        string? offer, string locale, CancellationToken ct);
    Task AttachTelegramLogin(long botId, long subject, long authDate, UsernameRegistration input, CancellationToken ct);
    Task<bool> CanReply(long botId, long subject, Guid ownerId, CancellationToken ct);
    Task<MiniAccess> ExchangeMini(long subject, long authDate, CancellationToken ct, long? botId = null, bool drafts = false);
    Task<MiniCardSession> OpenMiniCards(string secret, Guid workspace, long botId, CancellationToken ct);
    Task<TelegramState> Status(Credential credential, CancellationToken ct);
    Task SetToday(Credential credential, TelegramConsent consent, CancellationToken ct);
    Task<TelegramOwner?> TakeToday(long subject, long message, long sent, CancellationToken ct);
    Task SetDrafts(Credential credential, TelegramConsent consent, CancellationToken ct);
    Task<TelegramDraftSession?> TakeDraft(long subject, long message, long sent, CancellationToken ct);
    void StoreDraftCards(TelegramDraftCard[] cards);
    // Consumes one transcript preview after TakeDraft. Without a token it only discards a waiting preview.
    Task<string?> TakeTranscript(string? secret, CancellationToken ct);
    Task<string> Start(Credential credential, CancellationToken ct);
    Task<string?> Claim(string nonce, long subject, CancellationToken ct);
    Task Confirm(Credential credential, TelegramProof proof, CancellationToken ct);
    Task Disconnect(Credential credential, TelegramDisconnect input, CancellationToken ct);
}

// Per-clip consent. Every call owns a fresh scope and one transaction, locks the principal and the pair, rechecks
// draft consent and commits before it returns. Null means no authority, so the caller stays silent.
public interface ITelegramVoice
{
    Task<VoiceStep?> Offer(long subject, long message, long sent, VoiceFile? file, string provider, int daily, CancellationToken ct);
    // The commit is the claim. A repeated delivery finds nothing left to send and cannot pay twice.
    Task<VoiceStep?> Approve(long subject, long message, long sent, string secret, string provider, int daily, CancellationToken ct);
    Task<VoiceStep?> Cancel(long subject, long message, long sent, string secret, CancellationToken ct);
    // True while the claimed clip is still wanted. Ask again immediately before audio leaves the server.
    Task<bool> Pending(long subject, string secret, string provider, CancellationToken ct);
    // Without a transcript the claim ends as failed.
    Task<VoiceStep?> Complete(long subject, string secret, string provider, string? transcript, CancellationToken ct);
}

public interface ITelegramRetention
{
    // Removes expired one-time Telegram state that no user action will ever reach again.
    Task Sweep(CancellationToken ct);
}
