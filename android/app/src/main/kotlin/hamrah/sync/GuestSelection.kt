package hamrah.sync

import androidx.room.withTransaction
import hamrah.storage.DuePlan
import hamrah.storage.GuestDb
import hamrah.storage.WalletPolicy
import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

internal class GuestSelection(val scope: GuestScope, val rows: List<GuestCommand>, val excluded: Int) {
    val manifest = GuestManifest(scope, rows)

    fun labels(plan: GuestPlan): JSONArray {
        require(plan.items.map { it.sourceId } == rows.map { it.entityId })
        val manifestItems = JSONObject(manifest.previewJson).getJSONArray("items")
        val labels = JSONArray()
        rows.forEachIndexed { index, command ->
            val p = command.payload
            val row = JSONObject().put("id", command.entityId).put("kind", manifestItems.getJSONObject(index).getString("kind"))
                .put("classification", plan.items[index].classification)
                .put("label", p["name"] ?: p["title"] ?: p["description"] ?: "")
                .put("date", p["dueDate"] ?: p["openingDate"] ?: (p["occurredAt"] as? String)?.take(10))
                .put("time", p["dueTime"])
            for (key in listOf("slots", "categoryId", "accountId", "amount", "openingAmount", "unknownPolicy", "negativePolicy")) {
                if (key in p) row.put(key, p[key])
            }
            labels.put(row)
        }
        return labels
    }
}

// Read one consistent guest snapshot. Keep account identity stable across repeated merges and policy edits.
internal suspend fun GuestDb.selection(
    owner: String, workspace: String, epoch: String, revision: Long,
    aliases: JSONObject, queue: JSONObject, initial: Boolean
): GuestSelection = withTransaction {
    val dao = guest()
    val space = dao.workspace()?.id ?: throw CloudError("empty")
    val ids = aliases.child(space)
    val operations = queue.child("operations")
    val rows = mutableListOf<GuestCommand>()
    var excluded = 0

    fun id(name: String) = ids.str(name) ?: newId().also { ids.put(name, it) }
    fun add(entity: String, type: String, values: Map<String, String>) {
        val key = operations.str(entity) ?: if (initial) newId().also { operations.put(entity, it) }
            else throw CloudError("guest.review_required")
        rows.add(GuestCommand(key, entity, type, values))
    }
    if (queue.getBoolean("tasks")) {
        val slots = dao.occurrences().groupBy { it.taskId }
        for (task in dao.tasks()) {
            val slot = slots[task.id]?.singleOrNull()
            if (slot == null || slot.done || task.title.length !in 1..240) {
                excluded++
                continue
            }
            val fields = mutableMapOf("title" to task.title, "dueDate" to slot.day, "timeZone" to task.zone)
            slot.time?.let { fields["dueTime"] = it }
            add(task.id, "CreateTask", fields)
        }
    }
    if (queue.getBoolean("money")) {
        val entries = dao.entries().associateBy { it.id }
        val purchases = dao.purchases().filter {
            val entry = entries.getValue(it.id)
            val date = OffsetDateTime.parse(entry.capturedAt.ifBlank { entry.createdAt })
                .atZoneSameInstant(java.time.ZoneId.of(entry.zone)).toLocalDate()
            val eligible = entry.kind == "purchase" && it.title.length <= 500 && date.toString() == entry.businessDate
            if (!eligible) excluded++
            eligible
        }.sortedBy { it.id }
        for ((key, group) in purchases.groupBy { it.wallet }.toSortedMap()) {
            val policy = dao.policy(key) ?: WalletPolicy(key)
            val fields = mutableMapOf("name" to key, "kind" to if (key == "bank") "bank" else "cash",
                "currency" to "IRR", "unknownPolicy" to policy.unknown.name.lowercase(),
                "negativePolicy" to policy.negative.name.lowercase())
            if (policy.zeroOpening) {
                fields["openingAmount"] = "0"
                val opening = "opening:$key"
                fields["openingDate"] = ids.str(opening) ?: group.minOf { it.businessDate }
                    .also { ids.put(opening, it) }
            }
            add(id("wallet:$key"), "CreateAccount", fields)
        }
        for (key in purchases.map { it.category }.toSortedSet()) {
            add(id("category:$key"), "CreateAccount", mapOf("name" to key, "kind" to "expense", "currency" to "IRR"))
        }
        for (item in purchases) {
            val entry = entries.getValue(item.id)
            val occurred = OffsetDateTime.parse(entry.capturedAt.ifBlank { entry.createdAt }).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)
            val fields = mutableMapOf("accountId" to id("wallet:${item.wallet}"),
                "categoryId" to id("category:${item.category}"), "amount" to item.amountIrr.toString(),
                "currency" to "IRR", "timeZone" to entry.zone, "occurredAt" to occurred)
            if (item.title.isNotBlank()) fields["description"] = item.title
            add(item.id, "RecordExpense", fields)
        }
    }
    if (queue.optBoolean("plans")) {
        val imported = rows.filter { it.type == "RecordExpense" }.associateBy { it.entityId }
        for ((key, group) in dao.dues().groupBy { it.planId }.toSortedMap()) {
            val ordered = group.sortedBy { it.number }
            val first = ordered.first()
            val days = ordered.map { it.day }
            val complete = first.total == ordered.size && ordered.withIndex().all { (i, slot) ->
                slot.number == i + 1 && slot.total == first.total && slot.kind == first.kind &&
                    slot.title == first.title && slot.amountIrr == first.amountIrr &&
                    (slot.paymentId == null || !slot.cancelled &&
                        imported[slot.paymentId]?.payload?.get("amount") == slot.amountIrr.toString())
            }
            // Slots carry dates, not a calendar. Prefer Gregorian so released plans keep the same command and digest.
            val persian = listOf(false, true).firstOrNull { persian ->
                listOf(false, true).any { skip ->
                    DuePlan(first.title, first.kind, first.amountIrr, first.day, first.total, skip, persian).days() == days
                }
            }
            if (!complete || persian == null) throw CloudError("guest.review_required")
            val encoded = ordered.joinToString(",") { slot ->
                val state = when {
                    slot.cancelled -> "cancelled"
                    slot.paymentId != null -> "paid:${slot.paymentId}"
                    else -> "open"
                }
                "${slot.id}:${slot.day}:$state"
            }
            val fields = mutableMapOf("title" to first.title, "kind" to first.kind.name.lowercase(),
                "amount" to first.amountIrr.toString(), "currency" to "IRR", "slots" to encoded)
            if (persian) fields["calendar"] = "persian"
            add(key, "ImportDuePlan", fields)
        }
    }
    if (rows.isEmpty()) throw CloudError(if (initial) "empty" else "guest.review_required")
    if (rows.size > 250) throw CloudError("too_many")
    GuestSelection(GuestScope(owner, workspace, epoch, space, revision), rows, excluded)
}
