package hamrah.backup

import androidx.room.withTransaction
import hamrah.finance.Policy
import hamrah.finance.Voucher
import hamrah.storage.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.util.UUID

private const val zone = "Asia/Tehran"
private val wallets = listOf("wallet", "bank")
private fun JSONObject.text(name: String) = get(name) as String
private fun JSONObject.optional(name: String) = if (isNull(name)) null else text(name)
private fun JSONObject.day(name: String) = text(name).also {
    require(it.length == 10 && LocalDate.parse(it).toString() == it)
}
private fun JSONObject.timestamp(name: String) = text(name).also {
    require(it.endsWith("Z") && it.length <= 30)
    Instant.parse(it)
}
/** Absent on an expense. Only the literal true marks money that was received. */
private fun JSONObject.income() = has("income").also { if (it) require(get("income") == true) }
private fun Entry.voucher(amount: Long) =
    (if (income) Voucher.income(wallet, amount) else Voucher.expense(category, wallet, amount))
        .let { if (kind == "reversal") it.reversed() else it }
private fun JSONObject.title() = text("title").also { require(it.isNotBlank() && it.length <= 4000) }

internal class RestorePlan private constructor(
    val id: String, val savedAt: String, private val policies: List<WalletPolicy>,
    private val tasks: List<Pair<Task, Occurrence>>, private val entries: List<Pair<Entry, Long>>,
    private val writings: List<PrivateWriting>, private val routines: Routines?, private val dues: List<DueSlot>,
    private val projects: List<GuestProjectRow>,
) {
    val projectCount get() = projects.size
    val dueCount get() = dues.size
    val taskCount get() = tasks.size
    // A corrected record counts once and a deleted one not at all.
    private val current = entries.map { it.first }.let { rows ->
        val changed = rows.mapNotNullTo(mutableSetOf()) { it.previous }
        rows.filter { it.kind != "reversal" && it.id !in changed }
    }
    val purchases get() = current.count { !it.income }
    val incomes get() = current.count { it.income }
    val writingCount get() = writings.size
    val habitCount get() = routines?.habits?.size ?: 0
    val hasFocus get() = routines?.focus != null

    /** Never merges. A space with data is refused here, and [SafetyCopy.replace] is the only way to empty it first. */
    suspend fun install(db: GuestDb) = db.withTransaction {
        val dao = db.guest()
        require(db.fresh())
        val workspace = Workspace(1, id)
        if (dao.workspace() == null) dao.addWorkspace(workspace) else check(dao.restoreWorkspace(workspace) == 1)
        if (dues.isNotEmpty()) dao.addDues(dues)
        for (policy in policies) dao.upsertPolicy(policy)
        for (writing in writings) dao.upsertWriting(writing.row())
        routines?.let { dao.upsertRoutines(RoutineRow(id, it.json().toString())) }
        for ((task, slot) in tasks) {
            dao.addTask(task)
            dao.addOccurrence(slot)
        }
        if (projects.isNotEmpty()) dao.addProjects(projects)
        for ((entry, amount) in entries) {
            dao.addEntry(entry)
            val lines = entry.voucher(amount)
            for (p in listOf(lines.debit, lines.credit)) dao.addPosting(Posting(entry.id, p.side.name, p.account, p.amount))
        }
    }

    companion object {
        fun parse(snapshot: JSONObject): RestorePlan {
            val ids = mutableSetOf<String>()
            fun claim(key: String) = key.also {
                val uuid = UUID.fromString(it)
                require(uuid.toString() == it && uuid.variant() == 2 && uuid.version() in listOf(4, 7) && ids.add(it))
            }
            fun id(row: JSONObject) = claim(row.text("id"))
            val space = id(snapshot)
            val accounts = snapshot.getJSONObject("accounts")
            val policies = wallets.map { name ->
                val policy = accounts.getJSONObject(name)
                require(policy.has("opening") && policy.optional("opening") in listOf(null, "0"))
                WalletPolicy(name, 1, policy.optional("opening") == "0",
                    Policy.valueOf(policy.text("unknown").uppercase()), Policy.valueOf(policy.text("negative").uppercase()))
            }
            val slots = snapshot.getJSONArray("tasks")
            val rows = snapshot.getJSONArray("entries")
            require(slots.length() + rows.length() <= 10000)
            val tasks = List(slots.length()) {
                val r = slots.getJSONObject(it)
                val due = r.text("dueTime").ifEmpty { null }
                if (due != null) require(due.length == 5 && LocalTime.parse(due).toString() == due)
                val task = Task(id(r), r.title(), zone)
                task to Occurrence(newId(), task.id, "once", r.day("dueDate"), due, r.get("done") as Boolean)
            }
            val byId = mutableMapOf<String, JSONObject>()
            val pairs = mutableMapOf<String, MutableSet<String>>()
            val entries = List(rows.length()) {
                val r = rows.getJSONObject(it)
                val key = id(r)
                byId[key] = r
                val amount = r.text("irr").toLong()
                require(amount > 0 && amount.toString() == r.text("irr"))
                val kind = r.text("kind")
                val previous = r.optional("previous")
                val version = r.get("version") as Int
                require(version in 1..10000)
                if (kind == "purchase") require(previous == null && r.text("root") == key && version == 1)
                else {
                    require(kind in listOf("reversal", "replacement") && previous != null)
                    require(pairs.getOrPut(previous) { mutableSetOf() }.add(kind))
                }
                val time = r.timestamp("createdAt")
                val captured = if (r.isNull("capturedAt")) "" else r.timestamp("capturedAt")
                val income = r.income()
                require(r.text("wallet") in wallets &&
                    r.text("category") in if (income) listOf("other") else listOf("other", "food", "transport"))
                Entry(key, r.title(), r.day("businessDate"), captured, zone, r.text("category"), r.text("wallet"),
                    kind, previous, time, income) to amount
            }
            for ((entry, _) in entries) if (entry.previous != null) {
                val parent = byId.getValue(entry.previous)
                val row = byId.getValue(entry.id)
                // A correction adds a reversal and a replacement. A deletion adds the reversal alone and ends the chain.
                require("reversal" in pairs.getValue(entry.previous) && parent.text("kind") != "reversal" &&
                    parent.getInt("version") + 1 == row.getInt("version"))
                require(parent.text("root") == row.text("root") && parent.income() == row.income())
                // Only the replacement may carry corrected fields. The file header tells older readers about them.
                if (entry.kind == "reversal") for (field in amendable) require(parent.text(field) == row.text(field))
                require(parent.optional("capturedAt") == row.optional("capturedAt"))
                if (entry.kind == "reversal") require(parent.text("irr") == row.text("irr"))
            }
            val deleted = entries.map { it.first }.filter { it.kind == "reversal" && pairs[it.previous]?.size == 1 }
                .mapTo(mutableSetOf()) { byId.getValue(it.id).text("root") }
            val writings = if (snapshot.has("writings")) snapshot.getJSONArray("writings") else JSONArray()
            require(writings.length() <= 200)
            val privateRows = List(writings.length()) {
                val value = writings.getJSONObject(it)
                id(value)
                PrivateWriting.read(value)
            }.filter { it.retained() }
            val routines = if (snapshot.has("routines")) Routines.read(snapshot.getJSONObject("routines"), ids).also {
                require(it != Routines() && it.focus?.state != "running")
            } else null
            val dues = if (snapshot.has("dues")) {
                val list = snapshot.getJSONArray("dues")
                require(list.length() in 1..10000)
                val payments = mutableSetOf<String>()
                val plans = mutableMapOf<String, MutableList<DueSlot>>()
                List(list.length()) { index ->
                    val row = list.getJSONObject(index)
                    val plan = row.text("planId")
                    val siblings = plans.getOrPut(plan) { claim(plan); mutableListOf() }
                    val state = row.text("state")
                    require(state in listOf("paid", "open", "cancelled"))
                    require(row.has("paymentId") == (state == "paid"))
                    val payment = if (state == "paid") row.text("paymentId") else null
                    val amount = row.text("irr").toLong()
                    val kind = DueKind.valueOf(row.text("type").uppercase())
                    val slot = DueSlot(id(row), plan, row.title(), kind, amount, row.day("day"),
                        row.get("number") as Int, row.get("count") as Int, payment, state == "cancelled")
                    require(amount > 0 && amount.toString() == row.text("irr") && slot.title.length <= 100 &&
                        kind.name.lowercase() == row.text("type") && slot.day in "1900-01-01".."2200-12-31" &&
                        slot.number in 1..slot.total && slot.total in 1..120 && (kind != DueKind.CHECK || slot.total == 1))
                    if (payment != null) {
                        val purchase = byId.getValue(payment)
                        require(payments.add(payment) && payment !in deleted && purchase.text("kind") == "purchase" && !purchase.income() &&
                            purchase.text("category") == "other" && purchase.title() == slot.title &&
                            purchase.text("irr") == row.text("irr"))
                    }
                    require(siblings.all { it.kind == kind && it.title == slot.title && it.amountIrr == amount &&
                        it.total == slot.total && (it.number - slot.number) * it.day.compareTo(slot.day) > 0 })
                    siblings.add(slot)
                    slot
                }
            } else emptyList()
            val projects = if (snapshot.has("projects"))
                readProjects(snapshot.getJSONArray("projects"), space, tasks.map { it.first.id }.toSet(), ::claim)
            else emptyList()
            return RestorePlan(space, snapshot.timestamp("savedAt"), policies, tasks, entries, privateRows, routines, dues, projects)
        }
    }
}

/** True while this space holds no record, draft or setting that a restore could overwrite. */
internal suspend fun GuestDb.fresh(): Boolean = withTransaction {
    val dao = guest()
    dao.workspace()?.id?.let { dao.routineState(it) }?.let { it == Routines() } != false &&
        dao.projects().isEmpty() && !dao.hasUses() &&
        dao.dues().isEmpty() && dao.drafts().isEmpty() && dao.entries().isEmpty() && dao.tasks().isEmpty() &&
        dao.occurrences().isEmpty() && dao.postings().isEmpty() && dao.policies().isEmpty() &&
        dao.pruneWriting().isEmpty()
}

internal suspend fun GuestDb.archive(): JSONObject = withTransaction {
    val dao = guest()
    val policies = JSONObject()
    for (name in wallets) {
        val policy = dao.policy(name) ?: WalletPolicy(name)
        policies.put(name, JSONObject().put("opening", if (policy.zeroOpening) "0" else JSONObject.NULL)
            .put("unknown", policy.unknown.name.lowercase()).put("negative", policy.negative.name.lowercase()))
    }
    val tasks = JSONArray()
    val slots = dao.occurrences().groupBy { it.taskId }
    val entries = dao.entries()
    val titles = dao.tasks()
    require(entries.size + titles.size <= 10000 && slots.size == titles.size)
    for (task in titles) {
        val slot = slots.getValue(task.id).single()
        require(task.zone == zone && slot.slotKey == "once")
        tasks.put(JSONObject().put("id", task.id).put("title", task.title).put("done", slot.done)
            .put("dueDate", slot.day).put("dueTime", slot.time.orEmpty()))
    }
    val postings = dao.postings().groupBy { it.entryId }
    val byId = entries.associateBy { it.id }
    val roots = mutableMapOf<String, Pair<String, Int>>()
    val rows = JSONArray()
    for (entry in entries) {
        val trail = mutableListOf<Entry>()
        var origin = entry
        while (origin.previous != null && origin.id !in roots) {
            trail.add(origin)
            require(trail.size <= entries.size)
            origin = byId.getValue(requireNotNull(origin.previous))
        }
        var (root, version) = roots.getOrPut(origin.id) { origin.id to 1 }
        for (node in trail.asReversed()) roots[node.id] = root to ++version
        val lines = postings.getValue(entry.id)
        val amount = lines.first().amountIrr
        val voucher = entry.voucher(amount)
        require(entry.zone == zone && lines.size == 2 && listOf(voucher.debit, voucher.credit).all {
            Posting(entry.id, it.side.name, it.account, it.amount) in lines
        })
        rows.put(JSONObject().apply { if (entry.income) put("income", true) }.put("id", entry.id).put("root", root).put("version", version)
            .put("kind", entry.kind).put("previous", entry.previous).put("title", entry.title)
            .put("businessDate", entry.businessDate).put("wallet", entry.wallet).put("category", entry.category)
            .put("irr", amount.toString()).put("createdAt", entry.createdAt)
            .put("capturedAt", entry.capturedAt.takeIf { it.isNotBlank() }?.let { OffsetDateTime.parse(it).toInstant().toString() }))
    }
    val dues = dao.dues().map { slot ->
        require(!slot.cancelled || slot.paymentId == null)
        JSONObject().put("id", slot.id).put("planId", slot.planId).put("title", slot.title)
            .put("irr", slot.amountIrr.toString()).put("type", slot.kind.name.lowercase())
            .put("day", slot.day).put("number", slot.number).put("count", slot.total)
            .put("paymentId", slot.paymentId).put("state", when {
                slot.cancelled -> "cancelled"
                slot.paymentId != null -> "paid"
                else -> "open"
            })
    }
    val writings = dao.pruneWriting().map { it.writing().json() }
    val space = requireNotNull(dao.workspace()).id
    val now = Instant.now()
    val routines = dao.routineState(space).checkpoint(now.toEpochMilli())
    JSONObject().put("savedAt", now.toString()).put("id", space)
        .put("accounts", policies).put("tasks", tasks).put("entries", rows).also {
            val projects = dao.projects().mapIndexed { index, row ->
                val data = JSONObject(row.payload)
                require(row.workspace == space && row.id == data.text("id") && row.position == index)
                data
            }
            if (projects.isNotEmpty()) it.put("projects", JSONArray(projects))
            if (dues.isNotEmpty()) it.put("dues", JSONArray(dues))
            if (writings.isNotEmpty()) it.put("writings", JSONArray(writings))
            if (routines != Routines()) it.put("routines", routines.json())
            RestorePlan.parse(it)
        }
}
