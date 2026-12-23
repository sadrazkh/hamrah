package hamrah.sync

import java.security.MessageDigest
import java.time.Instant
import java.util.UUID

// GuestDigests.cs uses ordinal object keys, unchanged array order and exact Int32 settings.
internal fun canonical(value: Any?): String = when (value) {
    null, is Boolean, is Int -> value.toString()
    is String -> buildString {
        append('"')
        for (c in value) when (c) {
            '"', '\\' -> append('\\').append(c)
            '\b' -> append("\\b")
            '\u000c' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (c.code < 32) append("\\u").append(c.code.toString(16).padStart(4, '0')) else append(c)
        }
        append('"')
    }
    is List<*> -> value.joinToString(",", "[", "]") { canonical(it) }
    is Map<*, *> -> value.keys.map { it as String }.sorted().joinToString(",", "{", "}") {
        canonical(it) + ":" + canonical(value[it])
    }
    else -> throw IllegalArgumentException("Expected a guest command scalar")
}

internal fun digest(value: Any): String = MessageDigest.getInstance("SHA-256")
    .digest(canonical(value).encodeToByteArray(throwOnInvalidSequence = true))
    .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }

private fun validId(id: String) = UUID.fromString(id).let {
    it.toString() == id && it.variant() == 2 && (it.version() == 4 || it.version() == 7)
}

data class GuestScope(val ownerId: String, val workspaceId: String, val epoch: String,
                      val sourceSpaceId: String, val revision: Long)
data class GuestCommand(val operationId: String, val entityId: String, val type: String,
                        val payload: Map<String, Any?>, val version: Long = 1)
data class GuestMapping(val sourceId: String, val targetId: String, val classification: String, val targetVersion: String)
data class GuestPlan(val importId: String, val reviewDigest: String, val expiresAt: Instant,
                     val revision: String, val items: List<GuestMapping>)
data class GuestStatus(val importId: String, val state: String, val nextPart: String, val mappings: List<GuestMapping>)

/** Rebuild from the current local snapshot and signed-in owner before every approval or resume. */
class GuestManifest(private val scope: GuestScope, commands: List<GuestCommand>) {
    private val rows = commands.map { it.copy(payload = it.payload.toMap()) }
    private val kinds = rows.associate { row ->
        row.entityId to when (row.type) {
            "ImportDuePlan" -> "due_plan"
            "CreateTask" -> "task"
            "CreateAccount" -> when (row.payload["kind"]) {
                "cash", "bank" -> "ledger_account"
                "income", "expense" -> "category"
                else -> throw IllegalArgumentException("Unsupported account")
            }
            "RecordExpense", "RecordIncome" -> "entry"
            else -> throw IllegalArgumentException("Unsupported guest command")
        }
    }
    private fun body(row: GuestCommand) = mapOf("type" to row.type, "baseVersion" to null, "payload" to row.payload)
    private val sourceDigest: String
    val previewJson: String

    init {
        require(scope.sourceSpaceId != scope.workspaceId)
        require(scope.revision >= 0)
        require(listOf(scope.ownerId, scope.workspaceId, scope.epoch, scope.sourceSpaceId).all(::validId))
        require(rows.size in 1..250 && kinds.size == rows.size && rows.distinctBy { it.operationId }.size == rows.size)
        val items = rows.map { row ->
            require(validId(row.operationId) && validId(row.entityId) && row.version > 0)
            val allowed = when (row.type) {
                "ImportDuePlan" -> setOf("kind", "title", "amount", "currency", "slots", "calendar")
                "CreateTask" -> setOf("title", "dueDate", "dueTime", "timeZone", "reminderMinutes")
                "CreateAccount" -> setOf("name", "kind", "currency", "openingAmount", "openingDate",
                    "unknownPolicy", "negativePolicy")
                else -> setOf("amount", "accountId", "categoryId", "currency", "occurredAt", "timeZone", "description")
            }
            // Gregorian stays implicit, so released plans keep their digests.
            require(row.type != "ImportDuePlan" || row.payload["calendar"].let { it == null || it == "persian" })
            require(row.payload.all { (key, value) ->
                key in allowed && (if (key == "reminderMinutes") value is Int else value is String)
            })
            mapOf("sourceId" to row.entityId, "kind" to kinds.getValue(row.entityId),
                "version" to row.version.toString(), "digest" to digest(body(row)))
        }
        val source = mapOf("sourceSpaceId" to scope.sourceSpaceId, "items" to items, "includePrivate" to false)
        sourceDigest = digest(source)
        previewJson = canonical(source + mapOf("workspaceId" to scope.workspaceId,
            "epoch" to scope.epoch, "sourceDigest" to sourceDigest))
    }

    /** Every source needs an explicit decision. Only create decisions ever carry content. */
    fun approve(current: GuestManifest, plan: GuestPlan, mode: String, choices: Map<String, String>,
                now: Instant): GuestUpload {
        require(scope == current.scope && rows == current.rows && now < plan.expiresAt)
        require(validId(plan.importId) && plan.reviewDigest.matches(Regex("[0-9a-f]{64}")))
        require(plan.revision == scope.revision.toString())
        require(mode == "merge" || (mode == "transfer" && plan.revision == "0"))
        val mappings = plan.items.toList()
        require(mappings.map { it.sourceId } == rows.map { it.entityId } && choices.keys == kinds.keys)
        val available = mutableSetOf<String>()
        val uploads = mutableListOf<Map<String, Any>>()
        val decisions = rows.zip(mappings).map { (row, mapping) ->
            val id = row.entityId
            val action = choices.getValue(id)
            require(validId(mapping.targetId) && (action == "skip" || mapping.targetId == id))
            when (action) {
                "skip" -> require(mode == "merge")
                "link" -> {
                    require(mode == "merge" && mapping.classification == "possibleDuplicate" && mapping.targetVersion == "1")
                    available.add(id)
                }
                "create" -> {
                    require(mapping.classification == "new" && mapping.targetVersion == "0")
                    if (kinds[id] == "due_plan") {
                        val slots = row.payload.getValue("slots").toString().split(",")
                        for (slot in slots) {
                            val parts = slot.split(":")
                            if (parts[2] == "paid") require(parts[3] in available && kinds[parts[3]] == "entry")
                        }
                    }
                    if (kinds[id] == "entry") {
                        fun needs(field: String, kind: String) {
                            val ref = requireNotNull(row.payload[field] as? String)
                            require(ref in available && kinds[ref] == kind)
                        }
                        needs("accountId", "ledger_account")
                        needs("categoryId", "category")
                    }
                    val command = body(row) + mapOf("operationId" to row.operationId, "entityId" to id)
                    uploads.add(mapOf("sourceId" to id, "command" to command))
                    available.add(id)
                }
                else -> throw IllegalArgumentException("Unknown guest decision")
            }
            mapOf("sourceId" to id, "action" to action, "targetId" to mapping.targetId)
        }
        val header = mapOf("importId" to plan.importId, "reviewDigest" to plan.reviewDigest)
        val approval = canonical(header + mapOf("sourceDigest" to sourceDigest, "mode" to mode, "decisions" to decisions))
        val parts = uploads.chunked(if ("due_plan" in kinds.values) 10 else 25)
        return GuestUpload(approval) { live, status, time ->
            require(scope == live.scope.copy(revision = scope.revision))
            require(status.importId == plan.importId && status.mappings == mappings)
            if (status.state == "completed") return@GuestUpload null
            require(scope.revision == live.scope.revision && rows == live.rows && time < plan.expiresAt)
            val index = requireNotNull(status.nextPart.toIntOrNull())
            require(index in parts.indices && index.toString() == status.nextPart)
            require(status.state == if (index == 0) "approved" else "staged")
            canonical(header + mapOf("part" to status.nextPart, "final" to (index == parts.lastIndex),
                "items" to parts[index]))
        }
    }
}

class GuestUpload internal constructor(val approvalJson: String,
    private val build: (GuestManifest, GuestStatus, Instant) -> String?) {
    private var done = false

    /** Pass the latest authenticated status. A lost response never advances the local part number. */
    fun nextChunk(current: GuestManifest, status: GuestStatus, now: Instant): String? {
        if (done) return null
        val chunk = build(current, status, now)
        if (chunk == null) done = true
        return chunk
    }
}
