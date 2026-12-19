package hamrah.sync

import org.json.JSONArray
import org.json.JSONObject

data class CloudTask(
    val id: String, val title: String, val date: String, val time: String?, val done: Boolean,
    val version: String? = null, internal val scope: String? = null
) {
    val editable get() = version != null && scope != null
}
data class CloudExpense(val id: String, val title: String, val date: String, val amountIrr: Long)
data class CloudWarning(val sourceId: String, val accountId: String, val code: String)

data class ReviewItem(
    val id: String, val kind: String, val label: String, val classification: String,
    val amountIrr: Long? = null, val date: String? = null, val time: String? = null,
    val references: List<String> = emptyList(), val zeroOpening: Boolean = false,
    val unknownPolicy: String = "warn", val negativePolicy: String = "warn"
)

data class CloudState(
    val origin: String = "", val email: String = "", val ownerId: String? = null, val workspaceId: String? = null,
    val revision: Long = 0, val tasks: List<CloudTask> = emptyList(), val expenses: List<CloudExpense> = emptyList(),
    val review: List<ReviewItem> = emptyList(), val hasQueue: Boolean = false, val pending: Boolean = false,
    val completed: Boolean = false, val warning: CloudWarning? = null, val excluded: Int = 0,
    val transferAllowed: Boolean = false, val taskPending: Boolean = false,
    val finance: CloudFinanceState = CloudFinanceState()
)

internal fun JSONArray.objects() = List(length()) { getJSONObject(it) }
internal fun JSONObject.child(name: String): JSONObject = optJSONObject(name) ?: JSONObject().also { put(name, it) }
internal fun JSONObject.str(name: String): String? = if (isNull(name)) null else getString(name)
internal fun JSONArray.mappings() = objects().map {
    GuestMapping(it.getString("sourceId"), it.getString("targetId"), it.getString("classification"),
        it.getString("targetVersion"))
}

internal fun JSONObject.reviewItems() = getJSONArray("labels").objects().map {
    ReviewItem(it.getString("id"), it.getString("kind"), it.getString("label"), it.getString("classification"),
        it.str("amount")?.toLong(), it.str("date"), it.str("time"),
        listOfNotNull(it.str("accountId"), it.str("categoryId")), it.has("openingAmount"),
        it.optString("unknownPolicy", "warn"), it.optString("negativePolicy", "warn"))
}

internal fun JSONObject.visible(kind: String): Map<String, JSONObject> {
    val group = optJSONObject(kind) ?: return emptyMap()
    return group.keys().asSequence().associateWith { group.getJSONObject(it) }
}

internal fun JSONObject.taskRows(scope: String): List<CloudTask> {
    val titles = visible("task")
    val slots = visible("occurrence")
    val scheduled = slots.values.mapTo(hashSetOf()) { it.getString("taskId") }
    val tasks = slots.mapNotNull { (id, slot) ->
        val task = titles[slot.getString("taskId")] ?: return@mapNotNull null
        val state = slot.getString("state")
        val version = slot.str("_version")?.takeIf {
            state in setOf("open", "done") && (it.toLongOrNull() ?: 0) > 0
        }
        CloudTask(id, task.getString("title"), slot.getString("plannedDate"), slot.str("plannedTime"),
            state == "done", version, scope)
    } + titles.filterKeys { it !in scheduled }.map { (id, task) ->
        CloudTask(id, task.getString("title"), task.str("dueDate").orEmpty(), task.str("dueTime"),
            task.getString("state") == "done")
    }
    return tasks.sortedWith(compareBy({ it.done }, { it.date }, { it.time }, { it.id }))
}

internal fun JSONObject.expenseRows(): List<CloudExpense> {
    val entries = visible("entry")
    val reversed = entries.values.mapNotNullTo(hashSetOf()) { it.str("reversesId") }
    val amounts = visible("posting").values.filter { it.getInt("lineNo") == 1 }
        .associate { it.getString("entryId") to it.getString("amount").toLong() }
    return entries.mapNotNull { (id, entry) ->
        if (id in reversed || entry.getString("kind") != "expense") return@mapNotNull null
        CloudExpense(id, entry.str("description").orEmpty(), entry.getString("businessDate"), amounts.getValue(id))
    }.sortedWith(compareByDescending<CloudExpense> { it.date }.thenByDescending { it.id })
}
