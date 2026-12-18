using System.Text.Json;
using Hamrah.Workflows;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace Hamrah.Integration.Tests;

public sealed partial class DatabaseTests
{
    [Fact]
    public async Task DatabaseRejectsUnbalancedUnsealedCrossWorkspaceAndLateWrites()
    {
        var (_, space, _, _) = await StartStream();
        var owner = (Guid)(await Sql("SELECT user_id FROM access.membership WHERE workspace_id=$1", space))!;
        await using var scope = root.CreateAsyncScope();
        var foreign = (await scope.ServiceProvider.GetRequiredService<CreateWorkspace>()
            .Execute(owner, "Other", "en", default)).WorkspaceId;
        async Task<Guid> Account(Guid workspace) => (Guid)(await Sql("""
            INSERT INTO finance.ledger_account(workspace_id,id,name,class,kind,currency,created_at)
            VALUES ($1,uuidv7(),'seed','asset','bank','IRR',now()) RETURNING id
            """, workspace))!;
        var left = await Account(space);
        var right = await Account(space);
        var other = await Account(foreign);
        var id = Guid.CreateVersion7();
        var header = JsonSerializer.Serialize(new
        {
            workspace_id = space, id, operation_id = Guid.CreateVersion7(), ordinal = 1, kind = "transfer",
            occurred_at = "2026-02-01T22:00:00Z", time_zone = "Asia/Tehran", business_date = "2026-02-02",
            root_entry_id = id, chain_version = 1
        });
        static object Line(Guid account, int line, long amount) => new
            { account_id = account, id = Guid.CreateVersion7(), line_no = line, amount_irr = amount,
              side = line == 1 ? "debit" : "credit" };
        Task Post(params object[] lines) => Sql("SELECT finance.post_document($1::jsonb,$2::jsonb)",
            header, JsonSerializer.Serialize(lines));
        static async Task Invalid(Func<Task> action, string state = PostgresErrorCodes.CheckViolation)
        {
            var error = await Assert.ThrowsAsync<PostgresException>(action);
            Assert.Equal(state, error.SqlState);
        }
        await Invalid(() => Post(Line(left, 1, 0), Line(right, 2, 0)));
        await Invalid(() => Post(Line(left, 1, 5)));
        await Invalid(() => Post(Line(left, 1, 5), Line(right, 2, 4)));
        await Invalid(() => Post(Line(left, 1, 5), Line(other, 2, 5)), PostgresErrorCodes.ForeignKeyViolation);
        await Invalid(() => Sql("""
            INSERT INTO finance.entry SELECT * FROM jsonb_populate_record(NULL::finance.entry,
                $1::jsonb || jsonb_build_object('sealed',false,'created_at',now()))
            """, header));
        Assert.Equal(0L, await Sql("SELECT count(*) FROM finance.entry WHERE workspace_id=$1", space));
        await Post(Line(left, 1, long.MaxValue), Line(right, 2, long.MaxValue));
        await Invalid(() => Sql("UPDATE finance.posting SET amount_irr=1 WHERE workspace_id=$1", space));
        await Invalid(() => Sql("DELETE FROM finance.entry WHERE workspace_id=$1", space));
        await Invalid(() => Sql("""
            INSERT INTO finance.posting(workspace_id,id,entry_id,account_id,line_no,side,amount_irr,created_at)
            VALUES ($1,uuidv7(),$2,$3,3,'credit',1,now())
            """, space, id, right));
        Assert.Equal(2L, await Sql("SELECT count(*) FROM finance.posting WHERE workspace_id=$1", space));
        Assert.False((bool)(await Sql("""
            SELECT EXISTS(SELECT FROM pg_proc p, aclexplode(p.proacl) a
                WHERE p.oid='finance.post_document(jsonb,jsonb)'::regprocedure AND a.grantee=0)
            """))!);
    }
}
