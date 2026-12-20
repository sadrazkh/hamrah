package hamrah.sync

import hamrah.storage.DuePlan
import org.json.JSONObject

internal val dueCommands = setOf("ScheduleDues", "SettleDue", "CancelDue")
data class CloudDue(val id: String, val kind: String, val title: String, val amount: Long,
                    val day: String, val number: Int, val total: Int)

internal fun JSONObject.openDues() = visible("due_slot").mapNotNull { (id, slot) ->
    if (slot.str("state") != "open" || slot.str("_version") != "1") return@mapNotNull null
    CloudDue(id, slot.getString("kind"), slot.getString("title"), slot.getString("amount").toLong(),
        slot.getString("dueDay"), slot.getInt("number"), slot.getInt("total"))
}.sortedBy { it.day }

internal fun scheduleCommand(plan: DuePlan): JSONObject {
    require(plan.days().isNotEmpty())
    return financeCommand("ScheduleDues", JSONObject().put("kind",plan.kind.name.lowercase())
        .put("title",plan.title.trim()).put("amount",plan.amountIrr.toString())
        .put("first",plan.first).put("count",plan.count.toString())
        .put("missing",if (plan.skip) "skip" else "last"))
}

internal fun dueCommand(due: CloudDue, wallet: String? = null, category: String? = null): JSONObject {
    val cmd = if (wallet == null) financeCommand("CancelDue",JSONObject()).put("payload",JSONObject())
    else financeCommand("SettleDue", JSONObject().put("accountId",wallet)
        .put("categoryId",requireNotNull(category)).put("amount",due.amount.toString()))
    return cmd.put("entityId",due.id).put("baseVersion","1")
}

internal fun JSONObject.matchesDue(command: JSONObject, receipt: JSONObject): Boolean {
    val id = command.getString("entityId")
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val results = (0 until ids.length()).map { ids.getString(it) }.toSet()
    val slots = visible("due_slot")
    val slot = slots[id] ?: return false
    if (id !in results) return false
    if (command.str("type") == "ScheduleDues") {
        return receipt.str("entityVersion") == "1" &&
            results.size == command.getJSONObject("payload").getInt("count") &&
            results.all { slots[it]?.str("planId") == id }
    }
    if (receipt.str("entityVersion") != "2" || slot.str("_version") != "2") return false
    if (command.str("type") == "CancelDue") return slot.str("state") == "cancelled" && slot.isNull("paymentId")
    val payment = slot.str("paymentId") ?: return false
    return slot.str("state") == "paid" && payment != id && payment in results &&
        slot.str("amount") == command.getJSONObject("payload").str("amount") &&
        visible("entry")[payment]?.str("kind") == "expense"
}
