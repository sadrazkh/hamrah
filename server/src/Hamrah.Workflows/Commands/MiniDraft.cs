using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public sealed partial class Replication
{
    private static ApiFault ChangedCard => new(409, "draft.changed");
    private static ApiFault MissingReceipt => new(404, "receipt.missing");

    public async Task<object> MiniDraft(ITelegram links, string secret, long bot, bool confirmations,
        IMiniRequest request, CancellationToken ct)
    {
        var workspace = request.WorkspaceId;
        object result = null!;
        await transaction.Execute(async token =>
        {
            var session = await links.OpenMiniCards(secret, workspace, bot, token);
            var scope = await stream.Open(workspace, session.Owner.Member, Guid.Empty, token);
            var cards = session.Cards.Where(c => c.Epoch == scope.Epoch).ToArray();
            TelegramDraftCard Match(Guid handle, string version) =>
                cards.SingleOrDefault(c => c.Token == handle && c.Version == version) ?? throw ChangedCard;
            async Task<Effect> Edit(Command cmd)
            {
                var effect = await assistant.Edit(workspace, "telegram", cmd, await finance.Choices(workspace, token), token);
                if (effect.Error == "draft.changed") throw ChangedCard;
                if (effect.Error != null) throw ApiFault.Invalid;
                stream.Append(scope, cmd, effect);
                return effect;
            }

            switch (request)
            {
                case MiniWorkspace:
                    result = await CurrentCards(workspace, cards, confirmations, token);
                    break;
                case MiniCapture capture:
                {
                    if (capture.Text.Length > 2000) throw ApiFault.Invalid;
                    var effect = await Edit(new(Guid.CreateVersion7(), Guid.CreateVersion7(), "CaptureText", null,
                        JsonSerializer.SerializeToElement(new
                        {
                            text = capture.Text, timeZone = session.Owner.Zone, capturedAt = session.Now,
                            locale = session.Owner.Locale, allowExternalProcessing = false
                        })));
                    var next = effect.Changes.Where(c => c.Kind == "draft_item").Select(c =>
                        new TelegramDraftCard(Guid.NewGuid(), c.Id, c.Version, c.Value!.Value.GetProperty("intent").GetString()!,
                            session.Now.AddMinutes(10), workspace, session.Owner.Member, scope.Epoch, confirmations)).ToArray();
                    if (next.Length is < 1 or > 2) throw ApiFault.Invalid;
                    links.StoreDraftCards([.. cards.Where(c => c.IsIncome), .. next]);
                    result = new { count = next.Length };
                    break;
                }
                case MiniDismiss dismiss:
                {
                    var card = Match(dismiss.Card, dismiss.Version);
                    await Edit(new(Guid.CreateVersion7(), card.Item, "DismissDraftItem", card.Version,
                        JsonSerializer.SerializeToElement(new { })));
                    links.StoreDraftCards(cards.Where(c => c.Token != card.Token).ToArray());
                    result = new { dismissed = true };
                    break;
                }
                case MiniRevision edit:
                {
                    var card = Match(edit.Card, edit.Version);
                    var choice = edit.Field is "accountId" or "categoryId";
                    if (choice && (!confirmations || !card.CanConfirm)) throw ApiFault.Forbidden;
                    var cmd = new Command(Guid.CreateVersion7(), card.Item, "ReviseDraftItem", card.Version,
                        JsonSerializer.SerializeToElement(new
                        {
                            field = edit.Field, mode = choice ? "choice" : "freeText", value = edit.Value
                        }));
                    var effect = await Edit(cmd);
                    var next = card with { Token = Guid.NewGuid(), Version = effect.Changes.Single().Version,
                        Review = null, Choices = null, Embedded = null };
                    // Replacing a card also invalidates bot reviews that selected its previous handle.
                    links.StoreDraftCards(cards.Select(c => c.Token == card.Token ? next : c).ToArray());
                    result = new { card = next.Token, next.Version };
                    break;
                }
                case MiniSelection select:
                {
                    var card = Match(select.Card, select.Version);
                    if (!confirmations || !card.CanConfirm) throw ApiFault.Forbidden;
                    Command? command = null;
                    await ReviewCard(links, scope, cards, card, "/review", false, token, cmd => command = cmd);
                    if (command == null) throw ChangedCard;
                    ReplaceCard(links, cards, card with { Embedded = new(session.Session, command) });
                    result = new { select.Card, select.Version, command.OperationId };
                    break;
                }
                case MiniApproval approval:
                    if (!confirmations) throw ApiFault.Forbidden;
                    if (!approval.Confirm) throw ApiFault.Invalid;
                    result = await MiniOutcome(links, scope, session.Session, cards, approval.OperationId, approval, token);
                    break;
                case MiniReceipt receipt:
                    result = await MiniOutcome(links, scope, session.Session, cards, receipt.OperationId, null, token);
                    break;
                default: throw ApiFault.Invalid;
            }
        }, ct);
        return result;
    }

    private async Task<object> CurrentCards(Guid workspace, TelegramDraftCard[] cards, bool confirmations,
        CancellationToken ct)
    {
        var rows = await assistant.Snapshot(workspace, ct);
        var items = new List<object>();
        var money = false;
        foreach (var card in cards)
        {
            var row = rows.SingleOrDefault(r => r.Kind == "draft_item" && r.Id == card.Item);
            if (row?.Version != card.Version || row.Value is not JsonElement draft ||
                draft.GetProperty("state").GetString() is not ("incomplete" or "ready") ||
                draft.GetProperty("intent").GetString() != card.Intent) continue;
            var canConfirm = confirmations && card.CanConfirm;
            money |= card.Intent == "RecordExpense" && canConfirm;
            items.Add(new { card = card.Token, card.Intent, card.Version, card.Expires, canConfirm,
                state = draft.GetProperty("state"), missing = draft.GetProperty("missing"),
                payload = draft.GetProperty("payload") });
        }
        var options = new List<object>();
        if (money)
        {
            var choices = await finance.Choices(workspace, ct);
            foreach (var row in await finance.Snapshot(workspace, ct))
            {
                var wallet = row.Kind == "ledger_account" && choices.Accounts.Contains(row.Id);
                if (!wallet && !(row.Kind == "category" && choices.Categories.ContainsKey(row.Id))) continue;
                options.Add(new { field = wallet ? "accountId" : "categoryId", value = row.Id,
                    label = Label(row.Value!.Value.GetProperty(wallet ? "name" : "title").GetString()!) });
            }
        }
        // Operation IDs let a fresh launch reconcile a dropped response even after consumption.
        var operations = cards.Where(c => c.Embedded != null).Select(c => new
        {
            c.Embedded!.Command.OperationId, acknowledgeOperationId = c.Embedded.Retry?.OperationId
        });
        return new { items, options, operations };
    }

    private async Task<object> MiniOutcome(ITelegram links, Scope scope, Guid session, TelegramDraftCard[] cards,
        Guid operation, MiniApproval? approval, CancellationToken ct)
    {
        var card = cards.SingleOrDefault(c => c.CanConfirm && c.Embedded is { } e &&
            (e.Command.OperationId == operation || e.Retry?.OperationId == operation));
        if (card?.Embedded is not { } review) throw approval == null ? MissingReceipt : ChangedCard;
        var retry = review.Retry?.OperationId == operation;
        var cmd = retry ? review.Retry! : review.Command;
        if (approval != null && (review.Session != session || approval.Acknowledge != retry)) throw ChangedCard;
        var outcome = await stream.Lookup(scope, operation, cmd, ct);
        if (outcome == null)
        {
            if (approval == null) throw MissingReceipt;
            if (retry && !await stream.Reviewed(scope, cmd, ct)) throw ChangedCard;
            outcome = await Draft(scope, "telegram", cmd, retry, ct);
            if (!retry && outcome.Warning is { } warning)
            {
                review = review with { Retry = cmd with { OperationId = Guid.CreateVersion7(), Warnings = [warning] } };
                ReplaceCard(links, cards, card with { Embedded = review });
            }
        }
        if (outcome.Code == "operation.reused" || outcome.OperationId != operation ||
            outcome.Epoch is Guid epoch && epoch != scope.Epoch) throw MissingReceipt;
        return new { outcome.OperationId, outcome.Status, outcome.Code,
            acknowledgeOperationId = retry ? null : review.Retry?.OperationId };
    }
}
