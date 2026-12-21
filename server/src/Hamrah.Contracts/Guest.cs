namespace Hamrah.Contracts;

public sealed record GuestItem(Guid SourceId, string Kind, string Version, string Digest);
public sealed record GuestPreview(Guid WorkspaceId, Guid Epoch, Guid SourceSpaceId, string SourceDigest,
    GuestItem[] Items, bool IncludePrivate, int? WritingVersion = null);
public sealed record GuestMapping(Guid SourceId, Guid TargetId, string Classification, string TargetVersion);
public sealed record GuestPlan(Guid ImportId, string ReviewDigest, DateTimeOffset ExpiresAt,
    string Revision, GuestMapping[] Items);
public sealed record GuestDecision(Guid SourceId, string Action, Guid TargetId);
public sealed record GuestApproval(Guid ImportId, string ReviewDigest, string SourceDigest,
    string Mode, GuestDecision[] Decisions);
public sealed record GuestUpload(Guid SourceId, Command Command);
public sealed record GuestChunk(Guid ImportId, string ReviewDigest, string Part, bool Final, GuestUpload[] Items,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? BalanceReview = null);

public sealed record GuestConsent(string PartDigest, int Count, string WarningsDigest);
public interface IGuestReviews
{
    string Seal(GuestConsent proof);
    GuestConsent Read(string token);
}
public sealed class GuestBalanceReview(Guid sourceId, BalanceWarning warning, string token) : Exception
{
    public Guid SourceId => sourceId;
    public BalanceWarning Warning => warning;
    public string Token => token;
}
public sealed record GuestCancel(Guid ImportId);
public sealed record GuestStatus(Guid ImportId, string State, string NextPart, GuestMapping[] Mappings);

public sealed record GuestSession(Guid Id, Guid WorkspaceId, Guid OwnerId, Guid MemberId, DateTimeOffset ExpiresAt)
{
    public string State { get; set; } = "preview";
    public string Review { get; set; } = "";
    public string? Staging { get; set; }
}

public sealed record GuestLink(Guid WorkspaceId, Guid SourceSpaceId, Guid SourceId, Guid TargetId,
    string Kind, string Version, string Digest);

public interface IGuestStore
{
    Task<Guid?> Destination(Guid importId, CancellationToken ct);
    Task<GuestSession?> Lock(Guid importId, CancellationToken ct);
    Task<GuestLink[]> Links(Guid workspaceId, Guid sourceSpaceId, Guid[] sources, CancellationToken ct);
    void Add(GuestSession session);
    void Add(GuestLink link);
    Task Expire(CancellationToken ct);
}
