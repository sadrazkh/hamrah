package hamrah.sync

import hamrah.preview.TodaySummaryPreview.Snapshot
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject
import java.math.BigInteger
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal val workspaceZone: ZoneId = ZoneId.of("Asia/Tehran")
internal fun workspaceDay(at: Instant = Instant.now()): LocalDate = at.atZone(workspaceZone).toLocalDate()

internal data class TodayKey(
    val origin: String, val owner: String, val session: String, val workspace: String,
    val epoch: String, val revision: Long, val day: LocalDate
)

internal fun CloudState.todayKey(day: LocalDate): TodayKey? {
    if (ownerId == null || workspaceId == null || closureSessionId == null ||
        finance.epoch.isBlank() || pending || hasQueue || review.isNotEmpty()) return null
    return TodayKey(origin, ownerId, closureSessionId, workspaceId, finance.epoch, revision, day)
}

private fun stale(): Nothing = throw CloudError("read.stale_cursor")
private fun JSONObject.amount(field: String): BigInteger {
    val value = opt(field) as? String ?: stale()
    return value.toBigIntegerOrNull()?.takeIf { it.toString() == value } ?: stale()
}

private suspend fun TodayKey.pages(
    operation: String, filters: JSONObject, field: String, connection: String,
    read: suspend (JSONObject) -> JSONObject, consume: (JSONObject, List<JSONObject>) -> Unit
) {
    val seen = hashSetOf<String>()
    var after: String? = null
    do {
        currentCoroutineContext().ensureActive()
        val variables = JSONObject(filters.toString()).put("ws", workspace).put("after", after ?: JSONObject.NULL)
        val response = read(JSONObject().put("operationName", operation).put("variables", variables))
        if (response.has("errors")) stale()
        val page = response.getJSONObject("data").getJSONObject(field)
        val snapshot = page.getJSONObject("snapshot")
        if (snapshot.str("workspaceId") != workspace || snapshot.str("epoch") != epoch ||
            snapshot.str("revision") != revision.toString() ||
            workspaceDay(Instant.parse(snapshot.getString("asOf"))) != day) stale()
        val rows = page.getJSONObject(connection)
        val nodes = rows.getJSONArray("nodes").objects()
        val info = rows.getJSONObject("pageInfo")
        val more = info.opt("hasNextPage") as? Boolean ?: stale()
        after = info.opt("endCursor") as? String
        if (nodes.size > 20 || (more && (nodes.isEmpty() || after.isNullOrBlank() || !seen.add(after))) ||
            (!more && !info.isNull("endCursor"))) stale()
        consume(page, nodes)
    } while (more)
}

// Only counts and exact decimal amounts leave this projection. No titles or private writing are cached.
internal suspend fun TodayKey.projectToday(
    local: CloudState, read: suspend (JSONObject) -> JSONObject
): Snapshot {
    if (local.todayKey(day) != this) stale()
    val tasks = mutableMapOf<String, String>()
    var due: Map<String, BigInteger>? = null
    var spending: BigInteger? = null
    var period: BigInteger? = null
    pages("Today", JSONObject().put("day", day.toString()).put("zone", workspaceZone.id)
        .put("money", true), "today", "tasks", read) { result, nodes ->
        for (row in nodes) {
            val state = row.getString("state")
            val id = row.getString("occurrenceId")
            if (state !in setOf("open", "done") || row.str("plannedDate") != day.toString() ||
                tasks.put(id, state)?.let { it != state } == true) stale()
        }
        val slots = mutableMapOf<String, BigInteger>()
        for (payment in result.getJSONArray("duePayments").objects()) {
            val value = payment.amount("outstanding")
            if (payment.str("dueOn") != day.toString() || value.signum() <= 0 ||
                slots.put(payment.getString("installmentId"), value) != null) stale()
        }
        val net = result.amount("expenses")
        if (due != null && due != slots || spending != null && spending != net) stale()
        due = slots
        spending = net
    }
    pages("ReviewMoney", JSONObject().put("from", day.minusDays(1).toString())
        .put("until", day.plusDays(1).toString()), "finances", "entries", read) { result, _ ->
        val net = result.amount("netExpense")
        if (period != null && period != net) stale()
        period = net
    }
    val slots = requireNotNull(due)
    return Snapshot(day.toString(), tasks.values.count { it == "open" },
        local.tasks.count { it.editable && !it.done && it.date.isNotBlank() && it.date < day.toString() },
        slots.size, local.drafts.count { it.ready }, local.drafts.count { !it.ready },
        slots.values.fold(BigInteger.ZERO, BigInteger::add).toString(),
        requireNotNull(spending).toString(), requireNotNull(period).toString(), partial = false, offline = false)
}

internal suspend fun CloudClient.readToday(key: TodayKey): Snapshot {
    // Release the storage lock between pages so sign-out and normal replication can proceed.
    val local = inspect { state() }
    return key.projectToday(local) { document ->
        inspect {
            if (workspaceDay() != key.day || !signedIn || root.getJSONObject("session").str("sessionId") != key.session ||
                owner != key.owner || origin != key.origin || workspace != key.workspace || epoch != key.epoch ||
                revision != key.revision || queue != null) stale()
            api("graphql", document)
        }
    }
}
