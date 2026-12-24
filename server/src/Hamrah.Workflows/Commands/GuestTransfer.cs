using System.Globalization;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class GuestTransfer(ICommandTransaction transaction, IAccounts accounts, IGuestStore store,
    IStream stream, IPlanning planning, IFinance finance, IAssistant assistant, IGuestReviews reviews, TimeProvider clock)
{
    private sealed record Review(GuestPreview Source, GuestPlan Plan, bool Empty)
    {
        public GuestApproval? Approval { get; set; }
        public List<string> Parts { get; init; } = [];
    }

    private static ApiFault Changed => new(409, "guest.review_required");
    private static ApiFault Missing => new(404, "guest.missing");
    private static bool Valid(Guid id) => id.Version is 4 or 7;
    private static bool Hex(string value) => value is { Length: 64 } && value.All(c => char.IsAsciiHexDigitLower(c));
    private static string Number(long n) => n.ToString(CultureInfo.InvariantCulture);
    private static bool Counter(string value, out long n) => long.TryParse(value, NumberStyles.None,
        CultureInfo.InvariantCulture, out n) && Number(n) == value;

    public async Task<GuestPlan> Preview(Credential credential, GuestPreview input, CancellationToken ct)
    {
        if (input.WritingVersion is not (null or 1) || !Valid(input.WorkspaceId) || !Valid(input.SourceSpaceId) || !Valid(input.Epoch) ||
            input.SourceSpaceId == input.WorkspaceId || input.Items is not { Length: >= 1 and <= 250 } ||
            input.Items.Any(i => i == null || !Valid(i.SourceId) || !Hex(i.Digest) ||
                !Counter(i.Version, out var version) || version == 0 ||
                i.Kind is not ("task" or "entry" or "category" or "ledger_account" or
                    "due_plan" or "occurrence" or "note" or "journal" or "draft_item")) ||
            input.Items.DistinctBy(i => i.SourceId).Count() != input.Items.Length) throw ApiFault.Invalid;
        if (input.SourceDigest != GuestDigests.Source(input.SourceSpaceId, input.Items, input.IncludePrivate))
            throw Changed;

        GuestPlan plan = null!;
        await transaction.Execute(async token =>
        {
            var (actor, member) = await accounts.Authorize(credential, input.WorkspaceId, token);
            var scope = await stream.Open(input.WorkspaceId, member, actor.DeviceId, token);
            if (scope.Epoch != input.Epoch) throw Changed;
            var links = (await store.Links(scope.WorkspaceId, input.SourceSpaceId,
                input.Items.Select(i => i.SourceId).ToArray(), token)).ToDictionary(l => l.SourceId);
            var empty = scope.Revision == 0 && !await planning.HasPlans(scope.WorkspaceId, token) &&
                !await finance.HasAccounts(scope.WorkspaceId, token) &&
                !await assistant.HasCaptures(scope.WorkspaceId, token);
            var taskIds = input.Items.Where(i => i.Kind == "task").Select(i => i.SourceId).ToArray();
            var retired = taskIds.Length == 0 ? [] : await planning.Retired(scope.WorkspaceId, taskIds, token);
            var privateIds = input.IncludePrivate && input.WritingVersion == 1
                ? input.Items.Where(i => i.Kind is "note" or "journal").Select(i => i.SourceId).ToArray()
                : Array.Empty<Guid>();
            var occupied = privateIds.Length == 0 ? [] : await planning.ExistingWriting(scope.WorkspaceId, privateIds, token);
            var existing = new List<Change>();
            if (input.Items.Any(i => i.Kind == "task"))
                existing.AddRange(await planning.Snapshot(scope.WorkspaceId, token));
            if (input.Items.Any(i => i.Kind is "ledger_account" or "entry" or "category" or "due_plan"))
                existing.AddRange(await finance.Snapshot(scope.WorkspaceId, token));
            var index = existing.ToDictionary(c => (c.Kind, c.Id));
            var reversed = existing.Where(c => c.Kind == "entry" && c.Value!.Value.TryGetProperty("reversesId", out _))
                .Select(c => c.Value!.Value.GetProperty("reversesId").GetGuid()).ToHashSet();
            // A guest plan is one atomic decision. Compare every member with the imported state.
            var plans = existing.Where(c => c.Kind == "due_slot").ToLookup(c => c.Value!.Value.GetProperty("planId").GetGuid());
            var mappings = input.Items.Select(item =>
            {
                links.TryGetValue(item.SourceId, out var link);
                var target = link?.TargetId ?? item.SourceId;
                index.TryGetValue((item.Kind, target), out var row);
                if (item.Kind == "due_plan" && plans.Contains(target))
                {
                    var members = plans[target].OrderBy(x => x.Value!.Value.GetProperty("number").GetInt32()).ToArray();
                    var unchanged = members.All(x =>
                    {
                        var v = x.Value!.Value;
                        return !v.TryGetProperty("originalDay", out _) &&
                            (!v.TryGetProperty("paymentId", out var payment) || !reversed.Contains(payment.GetGuid()));
                    });
                    var first = members[0].Value!.Value;
                    var slots = string.Join(",", members.Select(x =>
                    {
                        var value = x.Value!.Value;
                        var paid = value.TryGetProperty("paymentId", out var payment) ? ":" + payment.GetString() : "";
                        return $"{x.Id}:{value.GetProperty("dueDay")}:{value.GetProperty("state")}{paid}";
                    }));
                    var payload = new Dictionary<string, object>
                    {
                        ["title"] = first.GetProperty("title"), ["kind"] = first.GetProperty("kind"), ["currency"] = "IRR",
                        ["amount"] = first.GetProperty("amount"), ["slots"] = slots
                    };
                    bool Same() => GuestDigests.Item(new(target, target, "ImportDuePlan", null,
                        JsonSerializer.SerializeToElement(payload))) == item.Digest;
                    // Slots store dates, not a calendar. The reviewed digest shows which of the two forms was sent.
                    var exact = unchanged && (Same() || payload.TryAdd("calendar", "persian") && Same());
                    row = members[0] with { Version = exact ? "1" : "2" };
                }
                var classification = item.Kind switch
                {
                    "occurrence" or "draft_item" => "blocked",
                    "note" or "journal" when privateIds.Length == 0 => "blocked",
                    "note" or "journal" when link != null || occupied.Contains(target) => "conflict",
                    "task" when retired.Contains(target) => "conflict",
                    _ when link == null && row == null => "new",
                    _ when link != null && link.Kind == item.Kind && link.Digest == item.Digest &&
                        link.Version == item.Version && row?.Version == "1" &&
                        !(item.Kind == "entry" && reversed.Contains(target)) => "possibleDuplicate",
                    _ => "conflict"
                };
                return new GuestMapping(item.SourceId, target, classification, row?.Version ?? "0");
            }).ToArray();
            var session = new GuestSession(Guid.CreateVersion7(), scope.WorkspaceId, actor.UserId, member,
                clock.GetUtcNow().AddMinutes(15));
            var revision = Number(scope.Revision);
            var digest = GuestDigests.Hash(new { session.Id, session.OwnerId, session.MemberId, session.ExpiresAt,
                input, revision, empty, mappings });
            plan = new(session.Id, digest, session.ExpiresAt, revision, mappings);
            session.Review = JsonSerializer.Serialize(new Review(input, plan, empty));
            store.Add(session);
        }, ct);
        return plan;
    }

    private async Task<GuestStatus> Run(Credential credential, Guid id, object? request, CancellationToken ct)
    {
        if (!Valid(id)) throw ApiFault.Invalid;
        GuestStatus result = null!;
        await transaction.Execute(async token =>
        {
            var workspace = await store.Destination(id, token) ?? throw Missing;
            var (actor, member) = await accounts.Authorize(credential, workspace, token);
            var scope = await stream.Open(workspace, member, actor.DeviceId, token);
            var session = await store.Lock(id, token) ?? throw Missing;
            if (session.OwnerId != actor.UserId || session.MemberId != member || session.WorkspaceId != workspace)
                throw ApiFault.Forbidden;
            var review = JsonSerializer.Deserialize<Review>(session.Review)!;
            var active = session.State is "preview" or "approved" or "staged";
            var stale = review.Source.Epoch != scope.Epoch || review.Plan.Revision != Number(scope.Revision);
            if (active && session.ExpiresAt <= clock.GetUtcNow())
            {
                session.State = "expired";
                session.Staging = null;
            }
            if (request is GuestCancel)
            {
                if (session.State == "completed") throw Changed;
                if (session.State != "expired") session.State = "cancelled";
                session.Staging = null;
            }
            else if (request != null)
            {
                if (session.State is "cancelled" or "expired" || (active && stale)) throw Changed;
                if (request is GuestApproval approval) Approve(session, review, approval);
                else await Upload(scope, session, review, (GuestChunk)request, token);
                session.Review = JsonSerializer.Serialize(review);
            }
            var state = request == null && active && stale && session.State != "expired"
                ? "reviewRequired" : session.State;
            result = new(id, state, Number(review.Parts.Count), review.Plan.Items);
        }, ct);
        return result;
    }

    public Task<GuestStatus> Approve(Credential credential, GuestApproval input, CancellationToken ct) =>
        Run(credential, input.ImportId, input, ct);
    public Task<GuestStatus> Upload(Credential credential, GuestChunk input, CancellationToken ct) =>
        Run(credential, input.ImportId, input, ct);
    public Task<GuestStatus> Cancel(Credential credential, GuestCancel input, CancellationToken ct) =>
        Run(credential, input.ImportId, input, ct);
    public Task<GuestStatus> Status(Credential credential, Guid id, CancellationToken ct) =>
        Run(credential, id, null, ct);

    private static void Approve(GuestSession session, Review review, GuestApproval input)
    {
        if (review.Approval != null)
        {
            if (GuestDigests.Hash(input) != GuestDigests.Hash(review.Approval)) throw Changed;
            return;
        }
        if (session.State != "preview" || input.ReviewDigest != review.Plan.ReviewDigest ||
            input.SourceDigest != review.Source.SourceDigest || input.Mode is not ("transfer" or "merge") ||
            input.Decisions == null || input.Decisions.Length != review.Plan.Items.Length ||
            input.Mode == "transfer" && !review.Empty) throw Changed;
        var choices = review.Plan.Items.ToDictionary(m => m.SourceId);
        foreach (var decision in input.Decisions)
        {
            if (decision == null || !choices.Remove(decision.SourceId, out var target) ||
                decision.TargetId != target.TargetId || !(decision.Action switch
                {
                    "create" => target.Classification == "new",
                    "skip" => input.Mode == "merge",
                    "link" => input.Mode == "merge" && target.Classification == "possibleDuplicate",
                    _ => false
                })) throw Changed;
        }
        review.Approval = input;
        session.State = input.Decisions.Any(d => d.Action == "create") ? "approved" : "completed";
    }
}
