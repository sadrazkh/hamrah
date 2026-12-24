package hamrah.composition

import android.app.Application
import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.room.Room
import hamrah.R
import hamrah.assistant.InputKind
import hamrah.backup.RestorePlan
import hamrah.backup.SafetyCopy
import hamrah.backup.eraseGuest
import hamrah.assistant.suggest
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.storage.Amendment
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Home
import hamrah.storage.Outcome
import hamrah.storage.WalletPolicy
import hamrah.storage.SavedExpense
import hamrah.storage.ScheduledTask
import hamrah.planning.Plan
import java.time.ZonedDateTime
import java.time.ZoneId
import hamrah.protection.reloadGuestAlerts
import hamrah.sync.CloudError
import hamrah.ui.WritingDesk
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class GuestModel(app: Application) : AndroidViewModel(app) {
    private val preferences = app.getSharedPreferences("preferences", 0)
    private val db = Room.databaseBuilder(app, GuestDb::class.java, "guest.db").build()
    internal val backupDb get() = db
    internal val safety by lazy { SafetyCopy(app) }
    private val store = GuestStore(db)
    internal val account by lazy { AccountModel(app, db, viewModelScope) }

    var persian by mutableStateOf(preferences.getBoolean("fa", true))
        private set
    var home by mutableStateOf<Home?>(null)
        private set
    var editor by mutableStateOf<Review?>(null)
        private set
    var message by mutableStateOf("")
    var mode by mutableStateOf(InputKind.AUTO)
    var busy by mutableStateOf(false)
        private set
    @get:StringRes
    var notice by mutableStateOf(0)
        private set

    /** An unfinished note survives a tab change, rotation, language change and the screen lock. */
    internal val desk = WritingDesk()

    init {
        load()
        viewModelScope.launch {
            // One observer covers review, payment, restore and every later guest change.
            db.invalidationTracker.createFlow("occurrence", "due_slot").conflate().collect {
                try { withContext(Dispatchers.IO) { app.reloadGuestAlerts(db) } }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { /* The next change, alarm or app start reconciles again. */ }
            }
        }
    }

    fun toggleLanguage() {
        persian = !persian
        preferences.edit().putBoolean("fa", persian).apply()
    }

    private fun perform(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        notice = 0
        viewModelScope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // User data, including the original sentence, must not go into logs.
                notice = R.string.failed
            } finally {
                busy = false
            }
        }
    }

    fun load() = perform { home = store.home() }

    /** Puts [plan] in place of everything in the guest space. The caller has shown what goes and asked twice. */
    internal suspend fun replace(plan: RestorePlan) {
        check(!desk.changed && editor == null)
        withContext(NonCancellable) {
            val other = withContext(Dispatchers.IO) { safety.replace(getApplication(), db, plan) }
            // The replacement is already stored. A transfer that could not be removed still refuses to continue.
            if (other) try { account.dropTransfers() } catch (_: CloudError) { }
        }
        desk.clear()
        home = store.home()
    }

    internal suspend fun erase() {
        withContext(NonCancellable) {
            val space = db.guest().workspace()?.id
            try {
                withContext(Dispatchers.IO) { getApplication<Application>().eraseGuest(db, safety) }
                account.dropTransfers()
            } finally {
                // A late step can fail after the records are gone. If they are still there, typed text stays too.
                if (space == null || db.guest().workspace()?.id != space) {
                    desk.clear()
                    message = ""
                    editor = null
                }
                home = store.home()
            }
        }
    }

    fun propose() {
        if (message.isBlank()) return
        val draft = suggest(message, ZonedDateTime.now(ZoneId.of("Asia/Tehran")), mode)
        if (!draft.taskOpen && !draft.expenseOpen) {
            notice = R.string.manual_mode
            return
        }
        perform {
            val id = store.open(draft)
            editor = Review(id, 1, draft)
            message = ""
            mode = InputKind.AUTO
            home = store.home()
        }
    }

    fun proposeDebit(amount: Long, reviewed: Home, day: String, claim: () -> Boolean = { true }) {
        val now = ZonedDateTime.now(ZoneId.of("Asia/Tehran"))
        if (busy || home !== reviewed || day != now.toLocalDate().toString() || editor != null || !claim()) {
            notice = R.string.outdated
            return
        }
        val capture = hamrah.bank.paymentDraft(amount, now, persian)
        perform {
            val id = store.open(capture)
            editor = Review(id, 1, capture)
            home = store.home()
        }
    }

    fun open(draft: Review) {
        if (busy) return
        editor = draft
        notice = 0
    }

    fun edit(draft: Review) {
        if (!busy) editor = draft
    }

    private suspend fun refresh(outcome: Outcome, reopen: Boolean, @StringRes saved: Int) {
        val id = editor?.id
        val latest = store.home()
        home = latest
        editor = if (reopen || outcome == Outcome.STALE) latest.drafts.find { it.id == id } else null
        notice = if (outcome == Outcome.SAVED) saved else R.string.outdated
    }

    fun keep(reopen: Boolean = false) {
        val draft = editor ?: return
        perform { refresh(store.revise(draft), reopen, if (reopen) 0 else R.string.draft_saved) }
    }

    fun discard(expense: Boolean, task: Boolean) {
        val draft = editor ?: return
        val c = draft.capture
        val remaining = c.copy(expenseOpen = c.expenseOpen && !expense, taskOpen = c.taskOpen && !task)
        perform { refresh(store.revise(draft.copy(capture = remaining)), true, 0) }
    }

    fun configure(policy: WalletPolicy) = perform {
        val outcome = store.configure(policy)
        home = store.home()
        notice = if (outcome == Outcome.SAVED) R.string.policy_saved else R.string.outdated
    }

    fun correct(previous: SavedExpense, next: Amendment, versions: Map<String, Long>, acknowledged: Boolean, done: () -> Unit) =
        change(R.string.money_corrected, done) { store.correct(previous, next, versions, acknowledged) }

    fun delete(row: SavedExpense, versions: Map<String, Long>, acknowledged: Boolean, done: () -> Unit) =
        change(if (row.income) R.string.income_deleted else R.string.purchase_deleted, done) {
            store.correct(row, null, versions, acknowledged)
        }

    suspend fun settlesDue(entry: SavedExpense) = store.settlesDue(entry.id)

    fun confirm(snapshot: Review, choice: Choice, acknowledged: Boolean) {
        if (snapshot != editor) return
        val version = home?.policy(snapshot.capture.wallet)?.version ?: return
        perform {
            val outcome = store.confirm(snapshot, choice, acknowledged, version)
            refresh(outcome, true, when (choice) {
                Choice.BOTH -> R.string.saved_both
                Choice.TASK -> R.string.saved_task
                Choice.EXPENSE -> if (snapshot.capture.income) R.string.saved_income else R.string.saved_expense
            })
        }
    }

    /** [done] runs only after the change is stored, so a form keeps its text when saving fails. */
    private fun change(@StringRes saved: Int, done: () -> Unit, action: suspend () -> Outcome) = perform {
        val outcome = action()
        home = store.home()
        notice = if (outcome == Outcome.SAVED) saved else R.string.item_changed
        if (outcome == Outcome.SAVED) done()
    }

    fun editTask(row: ScheduledTask, plan: Plan, done: () -> Unit) =
        change(R.string.task_updated, done) { store.editTask(row, plan) }

    fun deleteTask(row: ScheduledTask, done: () -> Unit) =
        change(R.string.task_deleted, done) { store.deleteTask(row) }

    fun quiet() { if (!busy) notice = 0 }

    fun mark(id: String, done: Boolean) = perform {
        store.markTask(id, done)
        home = store.home()
    }

    fun schedule(plan: hamrah.storage.DuePlan) = perform {
        store.schedule(plan)
        home = store.home()
    }

    fun cancelDue(slot: hamrah.storage.DueSlot, allPending: Boolean) = perform {
        refresh(store.cancelDue(slot, allPending), false, 0)
    }

    fun settle(slot: hamrah.storage.DueSlot, day: String, wallet: WalletPolicy, approved: Boolean) = perform {
        refresh(store.settle(slot, day, wallet.wallet, wallet.version, approved), false, R.string.saved_expense)
    }

    override fun onCleared() {
        db.close()
    }
}
