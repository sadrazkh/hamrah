package hamrah.sync

import android.content.Context
import hamrah.storage.GuestDb
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID

private val usernamePattern = Regex("[A-Za-z0-9_]{3,32}")
internal fun validUsername(value: String) = usernamePattern.matches(value)

/** The server ends its times with +00:00. Instant.parse accepts only Z before Java 12, so older Android versions reject them. */
internal fun serverTime(value: String): Instant = OffsetDateTime.parse(value).toInstant()

internal const val REPLICA_PROJECTION = 11
internal val connectionLock = Mutex()

class CloudClient(
    private val db: GuestDb,
    private val storage: CloudStorage,
    private val transport: CloudTransport,
) {
    constructor(context: Context, db: GuestDb) : this(db, SealedStorage(context.applicationContext), UrlTransport())

    internal suspend fun run(block: suspend CloudSession.() -> CloudState) = inspect(block)

    internal suspend fun <T> inspect(block: suspend CloudSession.() -> T): T = withContext(Dispatchers.IO) {
        connectionLock.withLock {
            val root = try { storage.read()?.let(::JSONObject) ?: JSONObject() }
            catch (_: Exception) { throw CloudError("storage") }
            try {
                CloudSession(db, storage, transport, root).block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudError) {
                throw e
            } catch (_: IllegalArgumentException) {
                throw CloudError("guest.review_required")
            } catch (_: Exception) {
                throw CloudError("server")
            }
        }
    }

    suspend fun restore() = run { state() }

    suspend fun login(origin: String, handle: String, password: String, create: Boolean = false) = run {
        val url = httpsOrigin(origin)
        val name = handle.trim()
        val legacy = !create && '@' in name
        if (!legacy && !validUsername(name)) throw CloudError("input.invalid")
        val key = if (legacy) "email" else "username"
        fun credentials() = JSONObject().put(key, name).put("password", password)
        if (create) transport.request(url, "/v1/auth/register", credentials(), null)
        val issued = transport.request(url, "/v1/auth/login", credentials().put("channel", "android"), null)
        start(url, name, issued)
        refreshReplica()
        state()
    }

    // No mutation goes through api() and its token retry path. Clear durably under
    // the same lock as foreground and background sync before the only POST.
    internal suspend fun closeExperiment(expected: CloudState, password: String, proof: ClosureProof) = run {
        val auth = root.optJSONObject("session") ?: throw CloudError("access.denied")
        require(testOrigin(expected.origin) && expected.closureSessionId != null &&
            auth.str("sessionId") == expected.closureSessionId && expected.origin == origin &&
            expected.ownerId == owner && expected.workspaceId == workspace && state().ownerId != null)
        if (api("capabilities").opt("experimentalAccountSuspension") != true) throw CloudError("unsupported")
        val url = origin
        val bearer = auth.getString("accessToken")
        val body = proof.close(password)
        clear()
        transport.request(url, "/v1/auth/close", body, bearer)
        state()
    }

    internal suspend fun cancelExperiment(address: String, identifier: String, password: String, code: String) = run {
        require(!signedIn && testOrigin(address))
        val body = cancellationBody(identifier,password,code)
        transport.request(httpsOrigin(address),"/v1/auth/cancel-closure",body,null)
        state()
    }

    suspend fun logout() = run {
        try {
            if (signedIn) api("auth/logout", JSONObject())
        } catch (_: CloudError) {
            throw CloudError("logout.offline")
        } finally {
            clear()
        }
        state()
    }

    suspend fun refresh() = run {
        synchronizeEdits()
        state()
    }

    suspend fun background(expected: CloudState, canContinue: () -> Boolean = { true }) =
        foreground(expected.copy(trash = null), canContinue)

    internal suspend fun foreground(expected: CloudState, canContinue: () -> Boolean = { true },
                                    hintSession: String? = null) = run {
        val current = state()
        if (hintSession != null && current.closureSessionId != hintSession) return@run current
        if (current.ownerId != null && current.ownerId == expected.ownerId &&
            current.origin == expected.origin && current.workspaceId == expected.workspaceId &&
            !current.hasQueue && current.finance.review == null && canContinue()) {
            synchronizeEdits(canContinue)
            if (expected.trash != null && financeIntent == null) trashScreen() else state()
        } else current
    }
    suspend fun discardEdit(edit: QueuedEdit) = run {
        removeSelected(edit)
        save()
        state()
    }

    suspend fun reapplyEdit(edit: QueuedEdit) = run {
        refreshReplica()
        reapply(edit)
        state()
    }

    suspend fun setTaskDone(task: CloudTask, done: Boolean, defer: Boolean = false) = run {
        deferTask = defer
        changeTask(task, done)
        state()
    }

    suspend fun moveOccurrence(task: CloudTask, day: String, time: String?, defer: Boolean = false) = run {
        deferTask = defer
        move(task, day, time)
        state()
    }

    suspend fun trashTask(task: CloudTask, defer: Boolean = false) = run {
        deferTask = defer
        archive(task)
        state()
    }

    suspend fun trash() = run {
        checkTaskWrite()
        refreshReplica()
        trashScreen()
    }

    suspend fun restoreTask(item: CloudTrashItem, defer: Boolean = false) = run {
        deferTask = defer
        recover(item)
        state()
    }
    suspend fun preview(includeMoney: Boolean = true, includeTasks: Boolean = true, includePlans: Boolean = false) = run {
        prepare(includeMoney, includeTasks, includePlans)
        state()
    }
    suspend fun approve(actions: Map<String, String>, mode: String) = run { submit(actions, mode) }
    suspend fun resume() = run { submit() }
    suspend fun confirmWarning() = run { submit(confirmed = true) }
    suspend fun cancel() = run { cancelQueue() }

    /**
     * An unfinished transfer keeps titles and amounts of guest records, and a prepared note keeps its whole text. Neither
     * can continue once the guest space is gone, so both leave this device for every account, without a request. The
     * session, the cloud copy, queued cloud edits and the account identifiers of earlier transfers stay.
     */
    internal suspend fun dropTransfers() = inspect {
        var found = root.remove("queues") != null
        root.optJSONObject("session")?.optJSONObject("privateView")?.let { views ->
            for (epoch in views.keys()) if (views.optJSONObject(epoch)?.remove("review") != null) found = true
        }
        if (found) save()
    }
}

internal fun identifier(value: String): String = UUID.fromString(value).toString().also { require(it == value) }

internal class CloudSession(
    val db: GuestDb,
    private val storage: CloudStorage,
    private val transport: CloudTransport,
    val root: JSONObject,
) {
    val signedIn get() = root.has("session")
    private val session get() = root.optJSONObject("session") ?: throw CloudError("access.denied")
    val origin get() = session.getString("origin")
    val owner get() = session.getString("userId")
    val workspace get() = session.getString("workspace")
    val replica get() = root.child("replica")
    val epoch get() = replica.getString("epoch")
    val revision get() = replica.optLong("revision", 0)
    private val scopeKey get() = "$origin/$owner/$workspace"
    var deferTask = false
    val outbox get() = root.child("deferredEdits").child(scopeKey)
    val aliases get() = root.child("aliases").child(scopeKey)
    var financeIntent: JSONObject?
        get() = root.child("financeIntents").optJSONObject(scopeKey)
        set(value) { root.child("financeIntents").put(scopeKey, value) }
    var taskIntent: JSONObject?
        get() = root.child("taskIntents").optJSONObject(scopeKey)
        set(value) { root.child("taskIntents").put(scopeKey, value) }

    val taskScope get() = "$scopeKey/${replica.str("epoch")}"
    fun tasks() = replica.taskRows(taskScope)
    var queue: JSONObject?
        get() = root.child("queues").optJSONObject(scopeKey)
        set(value) {
            root.child("queues").put(scopeKey, value)
        }

    fun save() {
        try { storage.write(root.toString()) }
        catch (_: Exception) { throw CloudError("storage") }
    }

    fun clear() {
        root.remove("session")
        root.remove("replica")
        save()
    }

    fun start(url: String, handle: String, issued: JSONObject) {
        if (issued.getString("channel") != "android") throw CloudError("access.denied")
        val workspaces = issued.getJSONArray("workspaceIds")
        if (workspaces.length() != 1) throw CloudError("unsupported")
        identifier(issued.getString("userId"))
        // Keep the existing sealed display key readable across upgrades and downgrades.
        issued.put("origin", url).put("email", handle).put("workspace", identifier(workspaces.getString(0)))
        root.remove("replica")
        root.put("session", issued)
        save()
    }

    // The server consumes a grant once. It repeats a rotation only for the same attempt, until the new
    // pair is first used. Keep both durably until the outcome is known, so a lost reply can be retried.
    private fun rotate() {
        val grant = session.str("refreshToken") ?: throw CloudError("access.denied")
        val attempt = session.str("rotationId") ?: UUID.randomUUID().toString().also {
            session.put("rotationId", it)
            save()
        }
        // Only access.denied and access.forbidden end the session, in api(). Anything else keeps it for retry.
        val pair = try {
            val result = transport.refresh(origin, grant, attempt)
            val spaces = result.getJSONArray("workspaceIds")
            if (result.getString("userId") != owner || result.getString("channel") != "android" ||
                result.getString("deviceId") != session.getString("deviceId") ||
                result.getString("sessionId") != session.getString("sessionId") ||
                (0 until spaces.length()).none { spaces.getString(it) == workspace })
                throw CloudError("access.denied")
            listOf("accessToken", "refreshToken", "accessExpiresAt", "expiresAt").associateWith(result::getString)
        } catch (_: JSONException) {
            throw CloudError("server")
        }
        for ((field, value) in pair) session.put(field, value)
        session.remove("rotationId")
        save()
    }

    // One explicit disclosure authorizes one request. Never retry a provider POST after 401.
    fun suggestOnce(body: JSONObject, active: () -> Boolean): JSONObject {
        if (!active()) throw CancellationException()
        return transport.request(origin, "/v1/assistant/suggest", body, session.getString("accessToken"))
    }

    fun api(path: String, body: JSONObject? = null): JSONObject {
        fun request() = transport.request(origin, "/v1/$path", body, session.getString("accessToken"))
        val rotating = !session.has("refreshToken") || serverTime(session.getString("accessExpiresAt")) <= Instant.now()
        try {
            if (rotating) rotate()
            return try { request() } catch (e: CloudError) {
                if (e.code != "access.denied" || rotating) throw e
                rotate()
                request()
            }
        } catch (e: CloudError) {
            if (e.code == "access.denied" || e.code == "access.forbidden") clear()
            throw e
        }
    }

    /** Sends no session and clears none, so a refusal here cannot sign anyone out. */
    fun anonymous(address: String, path: String, body: JSONObject) =
        transport.request(httpsOrigin(address), "/v1/$path", body, null)

    fun state(completed: Boolean = false): CloudState {
        if (!signedIn) return CloudState()
        if (!session.has("refreshToken") || serverTime(session.getString("expiresAt")) <= Instant.now()) {
            clear()
            return CloudState()
        }
        val q = queue
        val warning = q?.optJSONObject("challenge")?.let {
            CloudWarning(it.getString("sourceId"), it.getString("accountId"), it.getString("code"))
        }
        return CloudState(origin, session.getString("email"), owner, workspace, revision,
            tasks(), replica.expenseRows(), q?.reviewItems().orEmpty(), q != null,
            q?.has("approval") == true, completed, warning, q?.optInt("excluded") ?: 0,
            revision == 0L && replica.has("cursor") && q?.reviewItems()?.all { it.classification == "new" } == true,
            taskPending = taskIntent != null, finance = financeState(), edits = queuedEdits(), drafts = replica.draftRows(),
            habits = replica.habitRows(), focus = replica.currentFocus(), writing = privateView(), projects = replica.cloudProjects(),
            calendar = runCatching { calendar() }.getOrNull(), closureSessionId = session.str("sessionId"))
    }

    private fun validate(page: JSONObject) {
        if (page.getString("workspaceId") != workspace || page.getInt("schemaVersion") != 1)
            throw CloudError("unsupported")
    }

    private fun applyChanges(target: JSONObject, changes: List<JSONObject>) {
        for (row in changes) {
            val kind = row.getString("kind")
            if (kind !in setOf("task", "occurrence", "reminder", "recurrence", "calendar_state", "block", "proposal", "proposed_move", "entry", "posting",
                    "balance_policy", "ledger_account", "category", "capture", "draft_item", "due_slot", "obligation", "obligation_allocation",
                    "habit", "habit_log", "focus_session", "project", "goal", "goal_progress", "saving_goal", "saving_allocation")) continue
            val group = target.child(kind)
            val id = identifier(row.getString("id"))
            when (row.getString("action")) {
                "upsert" -> {
                    val value = row.getJSONObject("value")
                    value.put("_version", row.str("version"))
                    group.put(id, value)
                }
                "delete" -> group.remove(id)
                else -> throw CloudError("unsupported")
            }
        }
    }

    private fun snapshot() {
        val image = JSONObject().put("projection", REPLICA_PROJECTION)
        var suffix = ""
        val tokens = hashSetOf<String>()
        while (true) {
            val page = api("sync/snapshot?workspaceId=$workspace$suffix")
            validate(page)
            val epoch = identifier(page.getString("epoch"))
            val revision = page.getString("asOfRevision").toLong()
            require(revision >= 0L)
            if (suffix.isEmpty()) image.put("epoch", epoch).put("revision", revision)
            else require(image.getString("epoch") == epoch && image.getLong("revision") == revision)
            applyChanges(image, page.getJSONArray("records").objects())
            val next = page.str("nextPageToken")
            if (next == null) {
                image.put("cursor", page.getString("finalCursor").also { require(it.isNotBlank()) })
                break
            }
            require(next.isNotBlank() && tokens.add(next) && page.isNull("finalCursor"))
            suffix = "&pageToken=" + URLEncoder.encode(next, "UTF-8")
        }
        // Fence all older proposals in the same sealed commit as the replacement.
        for (id in outbox.keys()) {
            val item = outbox.getJSONObject(id)
            if (item.str("epoch") != image.str("epoch") && item.str("reason") !in setOf("inspect", "recovered"))
                item.put("reason", "epoch")
        }
        root.put("replica", image)
        save()
    }

    private fun pull() {
        do {
            val cursor = URLEncoder.encode(replica.getString("cursor"), "UTF-8")
            val page = api("sync/changes?workspaceId=$workspace&cursor=$cursor")
            validate(page)
            if (page.getString("epoch") != epoch) throw CloudError("sync.snapshot_required")
            for (batch in page.getJSONArray("batches").objects()) {
                val next = batch.getString("revision").toLong()
                if (next != revision + 1) throw CloudError("sync.snapshot_required")
                applyChanges(replica, batch.getJSONArray("changes").objects())
                replica.put("revision", next)
            }
            replica.put("cursor", page.getString("nextCursor"))
            save()
        } while (page.getBoolean("hasMore"))
    }

    fun refreshReplica() {
        // Earlier replicas lack calendar blocks and move proposals. Keep pending intents outside the image.
        if (!replica.has("cursor") || replica.optInt("projection") != REPLICA_PROJECTION) snapshot()
        try { pull() } catch (e: CloudError) {
            if (e.code != "sync.snapshot_required") throw e
            snapshot()
            pull()
        }
        api("sync/ack", JSONObject().put("workspaceId", workspace).put("epoch", epoch)
            .put("cursor", replica.getString("cursor")))
    }
}
