using Hamrah.Assistant;
using Hamrah.Contracts;
using Microsoft.Extensions.DependencyInjection;
using System.Net;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    private sealed record IncomeChat(DatabaseTests Test, VoiceChat Chat, Book Book) : IAsyncDisposable
    {
        public async Task<string> Send(string text) => await Chat.Say(text) ?? throw new InvalidOperationException("No reply.");
        public static string Line(string reply, string command) => reply.Split('\n')
            .First(line => line.StartsWith(command + " ", StringComparison.Ordinal));
        public static string Handle(string reply, string command) => Line(reply, command).Split(' ')[1];
        public async Task<long> Count(string table) =>
            (long)(await Test.Sql($"SELECT count(*) FROM {table} WHERE workspace_id=$1", Chat.Space))!;
        public async Task<string?> Cards() =>
            await Test.Sql("SELECT draft_cards FROM access.telegram_pair WHERE user_id=$1", Chat.User) as string;
        public ValueTask DisposeAsync() => Chat.DisposeAsync();
    }

    private async Task<IncomeChat> OpenIncomeChat()
    {
        var chat = await OpenVoiceChat();
        chat.App.Configuration["Telegram:ConfirmationsEnabled"] = "true";
        var epoch = (Guid)(await Sql("SELECT epoch FROM sync.sync_head WHERE workspace_id=$1", chat.Space))!;
        return new(this, chat, new(this, new("android", chat.Owner.DefaultRequestHeaders.Authorization!.Parameter!), chat.Space, epoch));
    }

    [Fact]
    public async Task TelegramIncomePostsOnceAndOnlyAfterApproval()
    {
        await using var chat = await OpenIncomeChat();
        var wallet = await chat.Book.Open("bank", "100000");
        await chat.Book.Open("expense");
        // Without an income category there is nothing to approve, so nothing is kept either.
        Assert.Contains("یک دستهٔ درآمد بسازید", await chat.Send("صاحبکارم ۵ میلیون تومن داد"));
        Assert.Null(await chat.Cards());
        var income = await chat.Book.Open("income");
        var receipts = await chat.Count("sync.receipt");
        var entries = await chat.Count("finance.entry");

        var offer = await chat.Send("صاحبکارم ۵ میلیون تومن داد");
        foreach (var part in new[] { "پیش‌نویس درآمد", "5,000,000 تومان (50,000,000 ریال)", "bank · income", "هنوز ثبت نشده است" })
            Assert.Contains(part, offer);
        // Clients in use show every draft of money as an expense, so none may exist before or after approval.
        Assert.Equal(0L, await chat.Count("assistant.capture"));
        Assert.Equal(receipts, await chat.Count("sync.receipt"));

        var stale = IncomeChat.Line(await chat.Send(IncomeChat.Line(offer, "/review")), "/approve");
        var edited = await chat.Send($"/edit {IncomeChat.Handle(offer, "/review")} amount ۴ میلیون تومان");
        Assert.Contains("4,000,000 تومان", edited);
        // The edit withdrew the review of the old amount and the old handle.
        Assert.Null(await chat.Chat.Say(stale));
        Assert.Null(await chat.Chat.Say(IncomeChat.Line(offer, "/review")));
        var review = await chat.Send(IncomeChat.Line(edited, "/review"));
        Assert.Contains("این درآمد ثبت شود؟", review);
        Assert.Contains("4,000,000 تومان (40,000,000 ریال)", review);
        Assert.Equal(entries, await chat.Count("finance.entry"));
        var approve = IncomeChat.Line(review, "/approve");
        Assert.Equal(HttpStatusCode.NoContent, (await chat.Chat.Deliver("text", approve, 9000, chat.Chat.Id + 1)).StatusCode);

        Assert.Equal("درآمد ثبت شد.", await chat.Send(approve));
        Assert.Equal("درآمد ثبت شد.", await chat.Send(approve));
        Assert.Equal(40100000m, await chat.Book.Balance(wallet));
        Assert.Equal(-40000000m, await chat.Book.Balance(income));
        Assert.Equal(entries + 1, await chat.Count("finance.entry"));
        Assert.Equal(receipts + 1, await chat.Count("sync.receipt"));
        Assert.Equal(0L, await chat.Count("assistant.capture"));
        // The posted card keeps its receipt but neither the text nor another chance to post.
        Assert.DoesNotContain("50000000", await chat.Cards());
        foreach (var command in new[] { "/review", "/dismiss", "/options" })
            Assert.Contains("قبلاً ثبت شده", await chat.Send(IncomeChat.Line(edited, command)));
        Assert.Equal(40100000m, await chat.Book.Balance(wallet));
    }

    [Fact]
    public async Task TelegramIncomeAsksForWhatItDoesNotKnow()
    {
        await using var chat = await OpenIncomeChat();
        await chat.Book.Open("bank");
        var cash = await chat.Book.Open("cash");
        await chat.Book.Open("income");
        await chat.Book.Open("expense");

        // "200 tomans" may mean 200 thousand, so the person has to say it.
        var offer = await chat.Send("علی ۲۰۰ تومن داد");
        Assert.Contains("مبلغ یا واحد لازم است", offer);
        Assert.Contains("حساب لازم است · income", offer);
        Assert.DoesNotContain("/review", offer);
        Assert.DoesNotContain("/approve", await chat.Send("/review " + IncomeChat.Handle(offer, "/tom")));
        var priced = await chat.Send($"/tom {IncomeChat.Handle(offer, "/tom")} ۲۰۰۰۰۰");
        Assert.Contains("200,000 تومان (2,000,000 ریال)", priced);
        var options = await chat.Send(IncomeChat.Line(priced, "/options"));
        Assert.DoesNotContain("expense", options);
        var chosen = await chat.Send(options.Split("cash\n")[1].Split('\n')[0]);
        Assert.Contains("cash · income", chosen);
        var renamed = await chat.Send($"/edit {IncomeChat.Handle(chosen, "/review")} title قرض علی");
        Assert.Contains("• قرض علی", renamed);
        Assert.Equal("درآمد ثبت شد.",
            await chat.Send(IncomeChat.Line(await chat.Send(IncomeChat.Line(renamed, "/review")), "/approve")));
        Assert.Equal(2000000m, await chat.Book.Balance(cash));
        Assert.Equal("قرض علی", await Sql("SELECT description FROM finance.entry WHERE workspace_id=$1", chat.Chat.Space));
    }

    [Fact]
    public async Task TelegramIncomeStaysApartFromOtherDrafts()
    {
        await using var chat = await OpenIncomeChat();
        var wallet = await chat.Book.Open("bank");
        await chat.Book.Open("income");
        await chat.Book.Open("expense");

        var mixed = await chat.Send("علی ۲ میلیون تومن داد، فردا ساعت ۹ با سارا تماس بگیرم");
        Assert.Contains("جداگانه بفرستید", mixed);
        Assert.Contains("سارا", mixed);
        Assert.Equal(0L, await chat.Count("assistant.capture"));
        // Another message leaves the pending income alone, and "/both" covers only the drafts of that message.
        var drafts = await chat.Send("۵۰۰ هزار تومان کفش خریدم، فردا ساعت ۹ با سارا تماس بگیرم");
        Assert.DoesNotContain("درآمد", drafts);
        Assert.Contains("سارا", await chat.Send(IncomeChat.Line(drafts, "/both")));
        Assert.Equal(1L, await chat.Count("assistant.capture"));
        var review = await chat.Send(IncomeChat.Line(mixed, "/review"));
        Assert.Equal("درآمد ثبت شد.", await chat.Send(IncomeChat.Line(review, "/approve")));
        Assert.Equal(20000000m, await chat.Book.Balance(wallet));

        // A second income says that the first one was never recorded.
        var first = await chat.Send("بابام یک میلیون تومان داد");
        Assert.DoesNotContain("درآمد قبلی", first);
        Assert.Contains("درآمد قبلی تأیید نشده بود و ثبت نشد", await chat.Send("مشتری ۳ میلیون تومان پرداخت کرد"));
        Assert.Null(await chat.Chat.Say(IncomeChat.Line(first, "/review")));

        var dismissed = await chat.Send("بابام یک میلیون تومان داد");
        Assert.Contains("چیزی ثبت نشد", await chat.Send(IncomeChat.Line(dismissed, "/dismiss")));
        Assert.Null(await chat.Chat.Say(IncomeChat.Line(dismissed, "/review")));
        Assert.Equal(20000000m, await chat.Book.Balance(wallet));
    }

    [Fact]
    public async Task TelegramIncomeEndsWithItsConsentEpochAndDeadline()
    {
        await using var chat = await OpenIncomeChat();
        var wallet = await chat.Book.Open("bank");
        await chat.Book.Open("income");
        const string text = "صاحبکارم ۵ میلیون تومن داد";
        async Task<string> Approval() =>
            IncomeChat.Line(await chat.Send(IncomeChat.Line(await chat.Send(text), "/review")), "/approve");

        // With confirmations off the card could never be finished, so the bot points to the app.
        chat.Chat.App.Configuration["Telegram:ConfirmationsEnabled"] = "false";
        Assert.Contains("در برنامهٔ همراه ثبت کنید", await chat.Send(text));
        Assert.Null(await chat.Cards());
        chat.Chat.App.Configuration["Telegram:ConfirmationsEnabled"] = "true";

        var restored = await Approval();
        await Sql("UPDATE sync.sync_head SET epoch=gen_random_uuid() WHERE workspace_id=$1", chat.Chat.Space);
        Assert.Null(await chat.Chat.Say(restored));

        async Task Sweep()
        {
            await using var scope = chat.Chat.App.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<ITelegramRetention>().Sweep(default);
        }
        var late = await Approval();
        await Sweep();
        Assert.Contains("50000000", await chat.Cards());
        await Sql("""
            UPDATE access.telegram_pair SET draft_cards=
                jsonb_set(draft_cards::jsonb, '{0,Expires}', to_jsonb(now() - interval '1 second'))::text WHERE user_id=$1
            """, chat.Chat.User);
        Assert.Null(await chat.Chat.Say(late));
        await Sweep();
        Assert.Null(await chat.Cards());

        var revoked = await Approval();
        await chat.Chat.Drafts(false);
        Assert.Null(await chat.Chat.Say(revoked));
        Assert.Equal(0m, await chat.Book.Balance(wallet));
    }

    [Fact]
    public async Task TelegramIncomeIsReadFromAnApprovedTranscript()
    {
        await using var chat = await OpenIncomeChat();
        var wallet = await chat.Book.Open("bank");
        await chat.Book.Open("income");
        chat.Chat.Net.Answer = "صاحبکارم پنج میلیون تومن داد";
        await chat.Chat.Say(VoiceChat.Command(await chat.Chat.Voice(), "send"));
        var preview = (await chat.Chat.Net.Message()).GetProperty("text").GetString();
        var offer = await chat.Send(VoiceChat.Command(preview, "capture"));
        Assert.Contains("5,000,000 تومان", offer);
        Assert.Equal(0m, await chat.Book.Balance(wallet));
        Assert.Equal("درآمد ثبت شد.",
            await chat.Send(IncomeChat.Line(await chat.Send(IncomeChat.Line(offer, "/review")), "/approve")));
        Assert.Equal(50000000m, await chat.Book.Balance(wallet));
    }

    [Theory]
    [InlineData("دیروز بابام یک میلیون تومان داد", "2026-12-23T08:30:00.0000000+00:00", "10000000")]
    [InlineData("بابام یک میلیون تومان داد", "2026-12-24T10:30:00.0000000+00:00", "10000000")]
    [InlineData("صاحبکارم ۵ میلیون داد", "2026-12-24T10:30:00.0000000+00:00", null)]
    [InlineData("علی ۹۹۹ تومن داد", "2026-12-24T10:30:00.0000000+00:00", null)]
    [InlineData("علی ۹۹۹ ریال داد", "2026-12-24T10:30:00.0000000+00:00", "999")]
    public void ReceivedMoneyKeepsItsDayAndNeverGuessesAScale(string text, string at, string? amount)
    {
        using var scope = root.CreateScope();
        var found = scope.ServiceProvider.GetRequiredService<IAssistant>()
            .ReadIncome(text, DateTimeOffset.Parse("2026-12-24T14:00:00+03:30"), "Asia/Tehran", "fa-IR");
        Assert.NotNull(found);
        Assert.Equal(DateTimeOffset.Parse(at), found.OccurredAt);
        Assert.Equal(amount, found.Amount);
        Assert.Empty(found.Rest);
    }

    [Theory]
    [InlineData("اگه علی پروژه رو تحویل بگیره، ۵ میلیون تومن بهم داد")]
    [InlineData("هر ماه، صاحبکارم ۵ میلیون تومن داد")]
    [InlineData("صاحبکارم ۵ میلیون تومن نداد")]
    [InlineData("۵۰۰ هزار تومان کفش خریدم")]
    [InlineData("فردا ساعت ۹ با سارا تماس بگیرم")]
    public void AnUncertainOrOtherMessageIsNeverAnIncome(string text) =>
        Assert.Null(TextParser.ReadIncome(text, DateTimeOffset.Parse("2026-12-24T14:00:00+03:30"), "Asia/Tehran", "fa-IR"));
}
