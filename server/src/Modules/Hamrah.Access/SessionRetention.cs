using Hamrah.Contracts;
using Microsoft.EntityFrameworkCore;

namespace Hamrah.Access;

/// <summary>
/// Removes a session family only after its idle or absolute deadline has passed. Such a session is refused
/// before its grants are examined, so removal cannot change the answer to any request. While a session can
/// still be used, every grant stays, whatever its own deadline. A used grant is what detects reuse and what
/// a lost rotation repeats. Revoked sessions stay until the same deadlines.
/// </summary>
internal sealed class SessionRetention(AccessDb db, TimeProvider clock) : ISessionRetention
{
    private const int Batch = 500;
    private const int Rounds = 20;

    public async Task<int> Sweep(CancellationToken ct)
    {
        // The margin absorbs clock differences between hosts.
        var cutoff = clock.GetUtcNow().AddDays(-1);
        var total = 0;
        // Each statement commits alone, skips rows in use and leaves the rest to the next hour.
        for (var round = 0; round < Rounds; round++)
        {
            var grants = await db.Database.ExecuteSqlAsync($"""
                DELETE FROM access.refresh_grant WHERE id IN (
                    SELECT g.id FROM access.refresh_grant g JOIN access.auth_session s ON s.id=g.session_id
                    WHERE s.expires_at < {cutoff} OR s.idle_until < {cutoff}
                    LIMIT {Batch} FOR UPDATE OF g SKIP LOCKED)
                """, ct);
            var sessions = await db.Database.ExecuteSqlAsync($"""
                DELETE FROM access.auth_session WHERE id IN (
                    SELECT s.id FROM access.auth_session s
                    WHERE (s.expires_at < {cutoff} OR s.idle_until < {cutoff})
                      AND NOT EXISTS (SELECT FROM access.refresh_grant g WHERE g.session_id=s.id)
                    LIMIT {Batch} FOR UPDATE SKIP LOCKED)
                """, ct);
            // Sign-in creates a device together with its only session.
            var devices = await db.Database.ExecuteSqlAsync($"""
                DELETE FROM access.device WHERE id IN (
                    SELECT d.id FROM access.device d
                    WHERE d.created_at < {cutoff}
                      AND NOT EXISTS (SELECT FROM access.auth_session s WHERE s.user_id=d.user_id AND s.device_id=d.id)
                    LIMIT {Batch} FOR UPDATE SKIP LOCKED)
                """, ct);
            total += grants + sessions + devices;
            if (grants < Batch && sessions < Batch && devices < Batch) break;
        }
        return total;
    }
}
