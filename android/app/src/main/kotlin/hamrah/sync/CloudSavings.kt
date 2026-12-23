package hamrah.sync

import hamrah.storage.newId
import org.json.JSONObject
import java.math.BigInteger

internal val savingCommands = setOf("BindSavingGoal", "AllocateSaving")

data class SavingLine(val id: String, val date: String, val debit: Boolean, val available: BigInteger)
data class CloudSaving(
    val id: String, val title: String, val project: String, val target: String, val goalVersion: String,
    val archived: Boolean, val version: String?, val account: String?, val progress: String,
    val lines: List<SavingLine>
)

internal fun JSONObject.savings(): List<CloudSaving> {
    if (optInt("projection") != REPLICA_PROJECTION) return emptyList()
    val goals = visible("goal").filterValues { it.str("source") == "finance" && it.str("unit") == "IRR" }
    if (goals.isEmpty()) return emptyList()
    val projects = visible("project")
    val savings = visible("saving_goal")
    val allocations = visible("saving_allocation").values
    val allocated = allocations.groupBy { it.getString("postingId") }
    val totals = allocations.groupBy { it.getString("savingId") }
    val entries = visible("entry")
    val reversed = entries.values.mapNotNullTo(hashSetOf()) { it.str("reversesId") }
    val postings = visible("posting").entries.groupBy { it.value.str("accountId") }
    return goals.mapNotNull { (id, goal) ->
        val projectId = goal.str("projectId")
        val project = projects[projectId]
        val archived = projectId != null && project?.str("state") != "active"
        val target = goal.str("target")?.toLongOrNull()?.takeIf { it > 0 }?.toString() ?: return@mapNotNull null
        val saving = savings[id]
        val account = saving?.getString("accountId")
        val total = totals[id].orEmpty().sumOf { it.getString("amount").toBigInteger() }
        if (saving != null && (saving.str("progress") != total.toString() ||
            saving.str("goalId") != id || saving.str("target") != target)) return@mapNotNull null
        val lines = if (account == null || archived) emptyList() else postings[account].orEmpty()
            .mapNotNull eligible@ { (key, line) ->
                val entryId = line.getString("entryId")
                val entry = entries[entryId] ?: return@eligible null
                val used = allocated[key].orEmpty()
                if (entryId in reversed || entry.str("kind") in setOf("opening", "reversal") ||
                    entry.str("reversesId") != null || used.any { it.str("savingId") == id } ||
                    line.str("side") !in setOf("debit", "credit")) return@eligible null
                val remaining = line.getString("amount").toBigInteger() -
                    used.sumOf { it.getString("amount").toBigInteger().abs() }
                if (remaining.signum() <= 0) return@eligible null
                SavingLine(key, entry.getString("businessDate"), line.str("side") == "debit", remaining)
            }.sortedWith(compareByDescending<SavingLine> { it.date }.thenBy { it.id })
        CloudSaving(id, goal.getString("title"), project?.str("title").orEmpty(), target, goal.getString("_version"),
            archived, saving?.getString("_version"), account, total.toString(), lines)
    }.sortedBy { it.title }
}

internal data class SavingChoice(val goal: CloudSaving, val account: String, val line: SavingLine? = null,
                                 val magnitude: String? = null) {
    val signed get() = magnitude?.let { if (line?.debit == false) "-$it" else it }

    fun command(ledger: CloudFinanceState): JSONObject {
        if (goal.archived || goal !in ledger.savings ||
            ledger.accounts.none { it.id == account && it.kind in setOf("cash", "bank") })
            throw CloudError("finance.conflict")
        val payload = JSONObject()
        if (line == null) {
            if (goal.version != null || goal.account != null || magnitude != null) throw CloudError("finance.conflict")
            payload.put("accountId", account).put("goalVersion", goal.goalVersion)
        } else {
            if (goal.version == null || goal.account != account || line !in goal.lines ||
                magnitude == null || financeAmount(magnitude, false, false) != magnitude ||
                magnitude.toBigInteger() > line.available) throw CloudError("finance.conflict")
            payload.put("postingId", line.id).put("amount", signed)
        }
        return JSONObject().put("type", if (line == null) "BindSavingGoal" else "AllocateSaving")
            .put("operationId", newId()).put("entityId", goal.id)
            .put("baseVersion", goal.version ?: JSONObject.NULL).put("payload", payload)
    }
}

internal suspend fun CloudClient.saveAllocation(expected: CloudState, choice: SavingChoice) = run {
    requireScope(expected)
    if (expected.closureSessionId == null || root.getJSONObject("session").str("sessionId") != expected.closureSessionId)
        throw CloudError("finance.conflict")
    val command = choice.command(replica.ledger())
    sendFinance(command, choice.goal.title)
    state()
}

internal fun JSONObject.matchesSaving(command: JSONObject, receipt: JSONObject): Boolean {
    val id = command.getString("entityId")
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val row = visible("saving_goal")[id] ?: return false
    val version = command.str("baseVersion")?.toLong()?.plus(1) ?: 1L
    if (receipt.str("operationId") != command.str("operationId") || receipt.str("entityId") != id ||
        receipt.str("epoch") != str("epoch") || receipt.str("status") != "accepted" ||
        receipt.str("entityVersion") != version.toString() || row.optLong("_version") < version ||
        row.str("goalId") != id || ids.optString(0) != id ||
        receipt.optLong("revision") !in 1L..optLong("revision")) return false
    val payload = command.getJSONObject("payload")
    if (command.str("type") == "BindSavingGoal")
        return ids.length() == 1 && row.str("accountId") == payload.str("accountId")
    if (command.str("type") != "AllocateSaving" || ids.length() != 2) return false
    val allocation = visible("saving_allocation")[ids.getString(1)] ?: return false
    return allocation.str("savingId") == id && allocation.str("postingId") == payload.str("postingId") &&
        allocation.str("amount") == payload.str("amount")
}
