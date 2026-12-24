package hamrah.composition

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import hamrah.R
import hamrah.assistant.IncomeOffer
import hamrah.storage.GuestDb
import hamrah.sync.CloudClient
import hamrah.sync.privateAction
import hamrah.storage.readWriting
import hamrah.sync.CloudError
import hamrah.sync.CloudState
import hamrah.sync.QueuedEdit
import hamrah.sync.CloudTask
import hamrah.sync.TodayKey
import hamrah.sync.readToday
import hamrah.sync.acceptsHints
import hamrah.sync.authorizeHints
import hamrah.sync.runWorkspaceHints
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import hamrah.sync.futureOptions
import hamrah.sync.CloudTrashItem
import hamrah.sync.financeProblem
import hamrah.sync.postFinance
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Lives in GuestModel but never writes guest data or starts a transfer on login. */
internal class AccountModel(app: Application, private val db: GuestDb, private val scope: CoroutineScope,
                            private val client: CloudClient = CloudClient(app, db)) {
    // A disconnected composer is never carried across cloud accounts or written to saved state.
    // Observed too. Otherwise a screen that read an empty box is not redrawn when the first letter arrives.
    private var composerScope by mutableStateOf("")
    var assistantText by mutableStateOf("")
        private set
    fun composer(key: String) = if (key == composerScope) assistantText else ""
    fun compose(key: String, text: String) {
        composerScope = key
        assistantText = text
        incomeLeftover = false
    }

    private class SentIncome(val composer: String, val text: String, val rest: String, val operation: String, val entity: String)
    // An income from the composer whose entry was handed over. Its text stays until the ledger or the queue has the entry.
    private var income: SentIncome? = null
    /** An income was saved and the other parts of its message are still in the box. */
    var incomeLeftover by mutableStateOf(false)
        private set

    fun recordIncome(session: CloudState, command: JSONObject, summary: String, composer: String, offer: IncomeOffer) {
        if (busy) return
        val defer = deferWrites
        income = SentIncome(composer, assistantText, offer.rest.joinToString("، "),
            command.getString("operationId"), command.getString("entityId"))
        run(R.string.saved_income) { postFinance(session, command, summary, defer) }
    }

    /** A direct answer, a checked receipt and a later sync all end here, so a lost answer cannot invite a second entry. */
    private fun finishIncome(next: CloudState?) {
        val sent = income ?: return
        if (next == null || next.edits.none { it.id == sent.operation } && next.finance.entries.none { it.root == sent.entity }) return
        income = null
        if (composerScope != sent.composer || assistantText != sent.text) return
        assistantText = sent.rest
        incomeLeftover = sent.rest.isNotEmpty()
    }

    suspend fun <T> inspectAssistant(action: suspend CloudClient.() -> T): T {
        if (busy || deferWrites) throw CloudError("network")
        return client.action()
    }

    /** Password, recovery code and devices keep their own messages. See docs/69-username.md. */
    val security = AccountSecurity(scope, client) {
        scope.launch {
            while (busy) delay(50)
            endSession()
        }
    }
    private fun endSession() = run { throw CloudError("access.denied") }

    val testBuild = app.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
    var closureResult by mutableStateOf<hamrah.ui.account.ClosurePreviewModel.Phase?>(null)
        private set

    fun submitClosure(cancel: Boolean, action: suspend CloudClient.() -> CloudState) {
        if (!testBuild || busy) return
        closureResult = hamrah.ui.account.ClosurePreviewModel.Phase.UNKNOWN
        run(onSuccess = {
            closureResult = if (cancel) hamrah.ui.account.ClosurePreviewModel.Phase.FRESH_LOGIN
                else hamrah.ui.account.ClosurePreviewModel.Phase.CLOSING
        }, action = action)
    }
    private var shown by mutableStateOf<CloudState?>(null)
    var state: CloudState?
        get() = shown
        private set(value) {
            shown = value
            finishIncome(value)
        }
    var busy by mutableStateOf(false)
        private set
    var problem by mutableIntStateOf(0)
        private set
    var notice by mutableIntStateOf(0)
        private set
    var syncStatus by mutableIntStateOf(0)
        private set
    var deferWrites by mutableStateOf(false)
        private set
    private var actionGeneration = 0L
    // Keep unsubmitted choices across tab switches and rotation without saving them into the system bundle.
    var reviewMode by mutableStateOf<String?>(null)
        private set
    var overrides by mutableStateOf<Map<String, String>>(emptyMap())
        private set

    suspend fun guestWriting() = db.readWriting().filter { it.trashedAt==null }

    fun chooseMode(mode: String) {
        if (!busy) reviewMode = mode
    }

    fun chooseAction(id: String, action: String) {
        if (!busy) overrides = overrides + (id to action)
    }

    internal fun run(
        message: Int = 0,
        onSuccess: () -> Unit = {},
        action: suspend CloudClient.() -> CloudState,
    ) {
        if (busy) return
        actionGeneration++
        busy = true
        clearMessages()
        scope.launch {
            try {
                val prior = state?.edits.orEmpty().map { it.id }.toSet()
                state = withContext(Dispatchers.IO) { client.action() }
                syncStatus = 0
                onSuccess()
                notice = when {
                    state?.finance?.pending == true -> 0
                    state?.edits?.any { it.id !in prior && it.reason == null } == true -> R.string.edit_queued
                    else -> message
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A failed reply can follow a persisted upload or a cleared session.
                state = try {
                    withContext(Dispatchers.IO) { client.restore() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    null
                }
                problem = when ((e as? CloudError)?.code) {
                    "edit.busy" -> R.string.edit_busy
                    "network" -> { deferWrites = true; R.string.cloud_network }
                    "storage" -> R.string.failed
                    "origin" -> R.string.cloud_origin_error
                    "empty" -> R.string.cloud_empty_selection
                    "too_many" -> R.string.cloud_too_many
                    "guest.review_required", "guest.missing" -> R.string.cloud_stale
                    "guest.plan_local" -> R.string.cloud_plan_local
                    "guest.already_completed" -> R.string.cloud_reconcile
                    "guest.balance_review" -> R.string.cloud_balance_error
                    "task.conflict" -> R.string.cloud_task_conflict
                    "task.pending" -> R.string.cloud_task_pending
                    "task.rejected" -> R.string.cloud_task_rejected
                    "task.blocked" -> R.string.cloud_schedule_blocked
                    "task.schedule" -> R.string.invalid_plan
                    "access.denied", "access.forbidden" -> R.string.cloud_denied
                    "access.rate_limited" -> R.string.cloud_wait
                    "input.invalid" -> R.string.cloud_invalid
                    "username.unavailable" -> R.string.cloud_name_taken
                    "unsupported" -> R.string.cloud_unsupported
                    "logout.offline" -> R.string.cloud_logout_offline
                    else -> financeProblem((e as? CloudError)?.code) ?: R.string.cloud_unavailable
                }
            } finally {
                if (state?.hasQueue != true || state?.pending == true) {
                    reviewMode = null
                    overrides = emptyMap()
                }
                busy = false
            }
        }
    }

    /** Runs after the guest space was replaced or erased. Waits for a running request, which could still save a transfer. */
    suspend fun dropTransfers() {
        while (busy) delay(50)
        actionGeneration++
        busy = true
        try {
            client.dropTransfers()
            if (state != null) state = client.restore()
        } finally {
            reviewMode = null
            overrides = emptyMap()
            busy = false
        }
    }

    fun clearMessages() {
        notice = 0
        problem = 0
    }

    fun discard(edit: QueuedEdit) = run { discardEdit(edit) }
    fun reapply(edit: QueuedEdit) = run { reapplyEdit(edit) }

    fun disconnected() {
        deferWrites = true
        syncStatus = R.string.cloud_sync_offline
    }

    private val foregroundLock = Mutex()

    suspend fun hints(expected: CloudState) = runWorkspaceHints(expected, { state },
        authorize = { client.authorizeHints(expected) }, refresh = { pollFor(expected) })

    suspend fun connectedToday(key: TodayKey) = client.readToday(key)

    suspend fun poll(): Boolean = pollFor(null)

    private suspend fun pollFor(subscription: CloudState?): Boolean = foregroundLock.withLock {
        pollLocked(subscription)
    }

    private suspend fun pollLocked(subscription: CloudState?): Boolean {
        while (busy) delay(200)
        val expected = state ?: return true
        if (subscription != null && !expected.acceptsHints(subscription)) return false
        if (expected.ownerId == null || expected.hasQueue || expected.finance.review != null) return true
        val generation = actionGeneration
        return try {
            val fresh = client.foreground(expected, hintSession = subscription?.closureSessionId)
            if (generation == actionGeneration) {
                deferWrites = false
                if (notice == R.string.edit_queued && fresh.edits.isEmpty()) notice = 0
                state = if (fresh.ownerId == expected.ownerId && expected.completed)
                    fresh.copy(completed = true) else fresh
                syncStatus = 0
                if (problem == R.string.cloud_network || problem == R.string.cloud_task_pending) problem = 0
            }
            true
        } catch (e: CloudError) {
            val cached = try { client.restore() } catch (_: CloudError) { null }
            if (generation == actionGeneration) {
                state = cached
                if (e.code == "network") deferWrites = true
                syncStatus = when (e.code) {
                    "task.conflict" -> R.string.cloud_task_conflict
                    "task.rejected" -> R.string.cloud_task_rejected
                    "task.blocked" -> R.string.cloud_schedule_blocked
                    "access.denied", "access.forbidden" -> R.string.cloud_denied
                    "storage" -> R.string.failed
                    else -> R.string.cloud_sync_retry
                }
                if (syncStatus != R.string.cloud_sync_retry) problem = syncStatus
            }
            false
        }
    }

    fun open() = run { restore() }

    fun signIn(origin: String, handle: String, password: String, create: Boolean) =
        run(onSuccess = { deferWrites = false }) { login(origin, handle, password, create) }

    fun signOut() = run(R.string.cloud_signed_out) { logout() }
    fun refreshCloud() = run(R.string.cloud_updated, { deferWrites = false }) { refresh() }
    fun openTrash() = run { trash() }
    fun closeTrash() = run { restore() }
    fun restoreDeleted(item: CloudTrashItem) {
        if (state?.trash?.contains(item) == true)
            run(R.string.cloud_restored) { restoreTask(item, deferWrites) }
    }

    fun trashSelected(task: CloudTask) {
        if (state?.tasks?.contains(task) == true)
            run(R.string.cloud_trashed) { trashTask(task, deferWrites) }
    }

    fun moveSelected(task: CloudTask, day: String, time: String?) {
        if (state?.tasks?.contains(task) == true)
            run(R.string.cloud_moved) { moveOccurrence(task, day, time, deferWrites) }
    }
    fun changeTask(task: CloudTask) {
        val current = state ?: return
        if (busy || current.ownerId == null || current.taskPending || current.finance.pending || current.hasQueue || current.pending ||
            current.review.isNotEmpty() || !task.editable || task !in current.tasks) return
        val done = !task.done
        run(if (done) R.string.cloud_task_done else R.string.cloud_task_reopened) {
            setTaskDone(task, done, deferWrites)
        }
    }

    suspend fun seriesOptions(session: CloudState, row: CloudTask) = client.futureOptions(session, row)

    fun prepare(money: Boolean, tasks: Boolean, plans: Boolean = false) {
        if (state?.taskPending == false && state?.finance?.pending == false) run { preview(money, tasks, plans) }
    }
    fun submit(choices: Map<String, String>, mode: String) = run { approve(choices, mode) }
    fun continueTransfer() = run { resume() }
    fun acceptWarning() = run { confirmWarning() }
    fun cancelTransfer() = run(R.string.cloud_cancelled) { cancel() }
}
