package hamrah.sync

import hamrah.DueScopePreview as Preview
import hamrah.storage.DueKind
import hamrah.storage.DuePlan
import org.json.JSONObject

internal val dueCommands = setOf("ScheduleDues", "SettleDue", "CancelDue", "DeferDue", "CancelFutureDues")
data class CloudDue(val id: String, val kind: String, val title: String, val amount: Long,
                    val day: String, val number: Int, val total: Int, val planId: String,
                    val version: String, val originalDay: String?)

internal fun JSONObject.openDues() = visible("due_slot").mapNotNull { (id, slot) ->
    if (slot.str("state") != "open" || (slot.str("_version")?.toLongOrNull() ?: 0) <= 0) return@mapNotNull null
    CloudDue(id, slot.getString("kind"), slot.getString("title"), slot.getString("amount").toLong(),
        slot.getString("dueDay"), slot.getInt("number"), slot.getInt("total"),
        slot.getString("planId"), slot.getString("_version"), slot.str("originalDay"))
}.sortedBy { it.day }

internal fun scheduleCommand(plan: DuePlan): JSONObject {
    require(plan.days().isNotEmpty())
    val payload = JSONObject().put("kind",plan.kind.name.lowercase())
        .put("title",plan.title.trim()).put("amount",plan.amountIrr.toString())
        .put("first",plan.first).put("count",plan.count.toString())
        .put("missing",if (plan.skip) "skip" else "last")
    // Omit the default so Gregorian plans keep the released command.
    if (plan.persian && plan.kind != DueKind.CHECK) payload.put("calendar","persian")
    return financeCommand("ScheduleDues", payload)
}

internal fun dueCommand(due: CloudDue, wallet: String? = null, category: String? = null): JSONObject {
    val cmd = if (wallet == null) financeCommand("CancelDue",JSONObject()).put("payload",JSONObject())
    else financeCommand("SettleDue", JSONObject().put("accountId",wallet)
        .put("categoryId",requireNotNull(category)).put("amount",due.amount.toString()))
    return cmd.put("entityId",due.id).put("baseVersion",due.version)
}

private fun CloudDue.previewRow() = Preview.Row(id, Preview.State.OPEN, version, day, originalDay)

internal fun CloudDue.deferReview(day: String, fa: Boolean): Pair<JSONObject,String>? {
    val rows = listOf(previewRow())
    val preview = Preview.show(rows, rows, Preview.Request.Defer(Preview.Scope.Selected(id), day), fa)
    if (!preview.canConfirm) return null
    val command = dueCommand(this).put("type","DeferDue").put("payload",JSONObject().put("dueDay",day))
    return command to preview.actionLabel
}

internal fun CloudDue.futureReview(open: List<CloudDue>, fa: Boolean): Pair<JSONObject,String>? {
    val affected = open.filter { it.planId == planId && it.number >= number }.sortedBy { it.number }
    if (affected.size < 2 || affected.first() != this || affected.distinctBy { it.number }.size != affected.size) return null
    val rows = affected.map { it.previewRow() }
    val preview = Preview.show(rows, rows, Preview.Request.Cancel(Preview.Scope.Future(rows.map { it.id })), fa)
    if (!preview.canConfirm) return null
    val payload = JSONObject().put("scope","future")
        .put("reviewed",affected.joinToString(",") { "${it.number}:${it.version}" })
    val label = if (fa) "لغو این نوبت و نوبت‌های باز بعدی" else "Cancel this and later open occurrences"
    return dueCommand(this).put("type","CancelFutureDues").put("payload",payload) to
        (label + " · ${affected.size}\n" + affected.joinToString(" · ") { "#${it.number} ${it.day}" })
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
    val expected = (command.getLong("baseVersion") + 1).toString()
    if (receipt.str("entityVersion") != expected || slot.str("_version") != expected) return false
    val payload = command.getJSONObject("payload")
    if (command.str("type") == "DeferDue") return results == setOf(id) && slot.str("state") == "open" &&
        slot.str("dueDay") == payload.str("dueDay") && slot.str("originalDay") != null && slot.isNull("paymentId")
    if (command.str("type") == "CancelFutureDues") {
        val reviewed = payload.getString("reviewed").split(",")
        if (results.size != reviewed.size || results.size != ids.length()) return false
        val matched = results.map { key ->
            val item = slots[key] ?: return false
            if (item.str("planId") != slot.str("planId") || item.str("state") != "cancelled" ||
                !item.isNull("paymentId")) return false
            "${item.getInt("number")}:${item.getLong("_version") - 1}"
        }
        return matched.toSet() == reviewed.toSet()
    }
    if (command.str("type") == "CancelDue") return slot.str("state") == "cancelled" && slot.isNull("paymentId")
    val payment = slot.str("paymentId") ?: return false
    return slot.str("state") == "paid" && payment != id && payment in results &&
        slot.str("amount") == command.getJSONObject("payload").str("amount") &&
        visible("entry")[payment]?.str("kind") == "expense"
}
