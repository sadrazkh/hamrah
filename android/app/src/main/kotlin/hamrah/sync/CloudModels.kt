package hamrah.sync

import org.json.JSONArray
import org.json.JSONObject

data class CloudSeries(val id: String, val version: String, val endsOn: String)

data class CloudTask(
    val id: String, val title: String, val date: String, val time: String?, val done: Boolean,
    val version: String? = null, internal val scope: String? = null,
    val taskId: String = id, val taskVersion: String? = null, val calendarVersion: String = "0",
    val timeZone: String? = null, val recurring: Boolean = false, val reminderMinutes: Int? = null,
    val series: CloudSeries? = null
) {
    val editable get() = version != null && scope != null
}
data class CloudExpense(val id: String, val title: String, val date: String, val amountIrr: Long)
data class CloudWarning(val sourceId: String, val accountId: String, val code: String)

data class ReviewItem(
    val id: String, val kind: String, val label: String, val classification: String,
    val amountIrr: Long? = null, val date: String? = null, val time: String? = null,
    val references: List<String> = emptyList(), val zeroOpening: Boolean = false,
    val unknownPolicy: String = "warn", val negativePolicy: String = "warn", val slots: List<List<String>> = emptyList()
)

data class CloudState(
    val origin: String = "", val handle: String = "", val ownerId: String? = null, val workspaceId: String? = null,
    val revision: Long = 0, val tasks: List<CloudTask> = emptyList(), val expenses: List<CloudExpense> = emptyList(),
    val review: List<ReviewItem> = emptyList(), val hasQueue: Boolean = false, val pending: Boolean = false,
    val completed: Boolean = false, val warning: CloudWarning? = null, val excluded: Int = 0,
    val transferAllowed: Boolean = false, val taskPending: Boolean = false,
    val finance: CloudFinanceState = CloudFinanceState(), val trash: List<CloudTrashItem>? = null,
    val edits: List<QueuedEdit> = emptyList(), val drafts: List<CloudDraft> = emptyList(),
    val habits: List<CloudHabit> = emptyList(), val focus: CloudFocus? = null, val writing: PrivateView? = null,
    val projects: List<CloudProject> = emptyList(),
    val calendar: CalendarReview? = null,
    internal val closureSessionId: String? = null,
)

internal fun JSONArray.objects() = List(length()) { getJSONObject(it) }
internal fun JSONObject.child(name: String): JSONObject = optJSONObject(name) ?: JSONObject().also { put(name, it) }
internal fun JSONObject.str(name: String): String? = if (isNull(name)) null else getString(name)
internal fun JSONArray.mappings() = objects().map {
    GuestMapping(it.getString("sourceId"), it.getString("targetId"), it.getString("classification"),
        it.getString("targetVersion"))
}

internal fun JSONObject.reviewItems() = getJSONArray("labels").objects().map {
    val slots = it.str("slots")?.split(",")?.map { slot -> slot.split(":") }.orEmpty()
    ReviewItem(it.getString("id"), it.getString("kind"), it.getString("label"), it.getString("classification"),
        it.str("amount")?.toLong(), it.str("date"), it.str("time"),
        listOfNotNull(it.str("accountId"), it.str("categoryId")) + slots.mapNotNull { slot -> slot.getOrNull(3) }, it.has("openingAmount"),
        it.optString("unknownPolicy", "warn"), it.optString("negativePolicy", "warn"), slots)
}

internal fun JSONObject.visible(kind: String): Map<String, JSONObject> {
    val group = optJSONObject(kind) ?: return emptyMap()
    return group.keys().asSequence().associateWith { group.getJSONObject(it) }
}

internal fun JSONObject.taskRows(scope: String): List<CloudTask> {
    val rules = visible("recurrence").mapNotNull { (id, rule) ->
        val version = rule.str("_version") ?: return@mapNotNull null
        val end = rule.str("endsOn") ?: return@mapNotNull null
        id to CloudSeries(id, version, end)
    }.toMap()
    val titles = visible("task")
    val slots = visible("occurrence")
    val calendar = visible("calendar_state").values.singleOrNull()?.getString("scheduleVersion") ?: "0"
    val scheduled = slots.values.mapTo(hashSetOf()) { it.getString("taskId") }
    val tasks = slots.mapNotNull { (id, slot) ->
        val task = titles[slot.getString("taskId")] ?: return@mapNotNull null
        val state = slot.getString("state")
        val version = slot.str("_version")?.takeIf {
            state in setOf("open", "done") && (it.toLongOrNull() ?: 0) > 0
        }
        CloudTask(id, task.getString("title"), slot.getString("plannedDate"), slot.str("plannedTime"),
            state == "done", version, scope, slot.getString("taskId"), task.str("_version"), calendar,
            slot.str("timeZone") ?: task.str("timeZone"), task.str("ruleId") != null,
            slot.str("plannedTime")?.let {
                slot.str("reminderMinutes")?.toIntOrNull() ?: task.str("reminderMinutes")?.toIntOrNull() ?: 10
            }, task.str("ruleId")?.let { rules[it] })
    } + titles.filterKeys { it !in scheduled }.map { (id, task) ->
        CloudTask(id, task.getString("title"), task.str("dueDate").orEmpty(), task.str("dueTime"),
            task.getString("state") == "done", scope = scope, taskVersion = task.str("_version"),
            calendarVersion = calendar, timeZone = task.str("timeZone"), recurring = task.str("ruleId") != null,
            series = task.str("ruleId")?.let { rules[it] })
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
