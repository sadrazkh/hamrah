package hamrah.storage

import androidx.room.withTransaction
import hamrah.assistant.Capture
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.confirmation.select
import hamrah.finance.Check
import hamrah.finance.BalancePolicy
import hamrah.finance.Side
import hamrah.finance.Voucher
import hamrah.planning.Plan
import hamrah.planning.parseDay
import java.math.BigInteger
import java.time.Instant
import java.security.SecureRandom
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

private val random = SecureRandom()

/** UUIDv7 is an identity only. Draft versions, not wall time, arbitrate competing edits. */
internal fun newId(): String {
    val msb = (System.currentTimeMillis() shl 16) or 0x7000L or random.nextInt(4096).toLong()
    val lsb = (random.nextLong() ushr 2) or Long.MIN_VALUE
    return UUID(msb, lsb).toString()
}

data class Home(
    val drafts: List<Review>,
    val purchases: List<SavedExpense>,
    val tasks: List<ScheduledTask>,
    val policies: List<WalletPolicy>,
    val dues: List<DueSlot> = emptyList(),
    val incomes: List<SavedExpense> = emptyList(),
) {
    fun policy(id: String) = policies.find { it.wallet == id } ?: WalletPolicy(id)
}

// Only an unknown opening or an explicit zero is supported in the guest ledger.
// With a known zero, the balance is the money received minus the money spent.
fun WalletPolicy.guard(amount: Long) =
    BalancePolicy(unknown, negative).check(if (zeroOpening) net else null, amount)

/** A larger expense or a smaller income takes money out of the wallet, so the account policy decides. */
fun WalletPolicy.guard(previous: SavedExpense, amount: Long): Check {
    if (!previous.income) {
        val before = if (net > Long.MAX_VALUE - previous.amountIrr) Long.MAX_VALUE else net + previous.amountIrr
        return BalancePolicy(unknown, negative).check(if (zeroOpening) before else null, amount)
    }
    return if (amount >= previous.amountIrr) Check.OK else guard(previous.amountIrr - amount)
}

enum class Outcome { SAVED, STALE, WARNING, BLOCKED }

class GuestStore(private val db: GuestDb) {
    private val dao = db.guest()

    suspend fun home(): Home = db.withTransaction {
        if (dao.workspace() == null) dao.addWorkspace(Workspace(1, newId()))
        val (incomes, purchases) = dao.money().partition { it.income }
        Home(dao.drafts().map { Review(it.id, it.version, it.data) }, purchases, dao.agenda(),
            dao.policies().map { counted(it) }, dao.dues().filterNot { it.cancelled }, incomes)
    }

    private suspend fun counted(policy: WalletPolicy) = policy.also {
        if (!it.zeroOpening) return@also
        val sum = dao.postings("asset/${it.wallet}").fold(BigInteger.ZERO) { total, row ->
            val amount = row.amountIrr.toBigInteger()
            if (row.side == Side.DEBIT.name) total + amount else total - amount
        }
        it.net = sum.coerceIn(Long.MIN_VALUE.toBigInteger(), Long.MAX_VALUE.toBigInteger()).toLong()
    }

    suspend fun schedule(plan: DuePlan) = db.withTransaction {
        val days = plan.days()
        require(days.isNotEmpty())
        val planId = newId()
        dao.addDues(days.mapIndexed { i, day ->
            DueSlot(newId(), planId, plan.title.trim(), plan.kind, plan.amountIrr, day, i + 1, days.size)
        })
    }

    suspend fun cancelDue(slot: DueSlot, allPending: Boolean = false): Outcome = db.withTransaction {
        if (slot.cancelled || slot.paymentId != null || dao.due(slot.id) != slot) return@withTransaction Outcome.STALE
        if (allPending) dao.cancelPending(slot.planId) else dao.cancelDue(slot.id)
        Outcome.SAVED
    }

    suspend fun settle(
        slot: DueSlot, day: String, wallet: String, version: Long, acknowledged: Boolean,
    ): Outcome = db.withTransaction {
        require(wallet == "wallet" || wallet == "bank")
        if (slot.cancelled || slot.paymentId != null || dao.due(slot.id) != slot || paymentDay() != day)
            return@withTransaction Outcome.STALE
        val policy = counted(dao.policy(wallet) ?: WalletPolicy(wallet))
        if (policy.version != version) return@withTransaction Outcome.STALE
        when (policy.guard(slot.amountIrr)) {
            Check.BLOCKED -> return@withTransaction Outcome.BLOCKED
            Check.UNKNOWN, Check.NEGATIVE -> if (!acknowledged) return@withTransaction Outcome.WARNING
            Check.OK -> Unit
        }
        val time = Instant.now().toString()
        val id = newId()
        post(Entry(id, slot.title, day, time, "Asia/Tehran", "other", wallet, createdAt = time),
            Voucher.expense("other", wallet, slot.amountIrr))
        dao.upsertPolicy(policy.copy(version = version + 1))
        dao.updateDue(slot.copy(paymentId = id))
        Outcome.SAVED
    }

    suspend fun configure(policy: WalletPolicy): Outcome = db.withTransaction {
        if ((dao.policy(policy.wallet)?.version ?: 0L) != policy.version) return@withTransaction Outcome.STALE
        dao.upsertPolicy(policy.copy(version = policy.version + 1))
        Outcome.SAVED
    }

    suspend fun open(capture: Capture): String = db.withTransaction {
        val id = newId()
        dao.addDraft(DraftRow(id, 1, capture))
        id
    }

    suspend fun markTask(id: String, done: Boolean) = dao.mark(id, done)

    /** A guest task has one occurrence, so the title, day and time belong together. The shown row must still be current. */
    suspend fun editTask(shown: ScheduledTask, plan: Plan): Outcome = db.withTransaction {
        val slot = dao.occurrence(shown.id)
        if (slot == null || shown !in dao.agenda()) return@withTransaction Outcome.STALE
        dao.renameTask(slot.taskId, plan.title)
        dao.moveOccurrence(slot.id, plan.date.toString(), plan.time?.toString())
        Outcome.SAVED
    }

    /** Projects name their tasks, so a deleted task leaves them too. Otherwise the next backup would be invalid. */
    suspend fun deleteTask(shown: ScheduledTask): Outcome = db.withTransaction {
        val slot = dao.occurrence(shown.id)
        if (slot == null || shown !in dao.agenda()) return@withTransaction Outcome.STALE
        for (row in dao.projects()) {
            val project = JSONObject(row.payload)
            val members = project.getJSONArray("taskIds").let { ids -> List(ids.length()) { ids.getString(it) } }
            if (slot.taskId in members)
                dao.updateProject(row.copy(payload = project.put("taskIds", JSONArray(members - slot.taskId)).toString()))
        }
        dao.deleteOccurrences(slot.taskId)
        dao.deleteTask(slot.taskId)
        Outcome.SAVED
    }

    private suspend fun post(entry: Entry, voucher: Voucher) {
        dao.addEntry(entry)
        for (line in listOf(voucher.debit, voucher.credit)) {
            dao.addPosting(Posting(entry.id, line.side.name, line.account, line.amount))
        }
    }

    suspend fun correct(
        previous: SavedExpense, amount: Long, walletVersion: Long, acknowledged: Boolean,
    ): Outcome = db.withTransaction {
        require(amount > 0 && amount != previous.amountIrr)
        if (previous !in dao.money()) return@withTransaction Outcome.STALE
        val before = dao.entry(previous.id) ?: return@withTransaction Outcome.STALE
        val policy = counted(dao.policy(before.wallet) ?: return@withTransaction Outcome.STALE)
        if (policy.version != walletVersion) return@withTransaction Outcome.STALE
        when (policy.guard(previous, amount)) {
            Check.BLOCKED -> return@withTransaction Outcome.BLOCKED
            Check.UNKNOWN, Check.NEGATIVE -> if (!acknowledged) return@withTransaction Outcome.WARNING
            Check.OK -> Unit
        }
        val time = Instant.now().toString()
        fun voucher(irr: Long) =
            if (before.income) Voucher.income(before.wallet, irr) else Voucher.expense(before.category, before.wallet, irr)
        val original = voucher(previous.amountIrr)
        post(before.copy(id = newId(), kind = "reversal", previous = before.id, createdAt = time), original.reversed())
        post(before.copy(id = newId(), kind = "replacement", previous = before.id, createdAt = time),
            voucher(amount))
        dao.upsertPolicy(policy.copy(version = policy.version + 1))
        Outcome.SAVED
    }

    private suspend fun isCurrent(review: Review): Boolean {
        val row = dao.draft(review.id) ?: return false
        val before = row.data
        val after = review.capture
        return row.version == review.version && before.capturedAt == after.capturedAt &&
            before.zone == after.zone &&
            (!after.expenseOpen || before.expenseOpen) && (!after.taskOpen || before.taskOpen)
    }

    private suspend fun keepRemaining(review: Review) {
        val data = review.capture
        if (data.expenseOpen || data.taskOpen) {
            dao.updateDraft(DraftRow(review.id, review.version + 1, data))
        } else {
            dao.removeDraft(review.id)
        }
    }

    suspend fun revise(review: Review): Outcome = db.withTransaction {
        if (!isCurrent(review)) return@withTransaction Outcome.STALE
        keepRemaining(review)
        Outcome.SAVED
    }

    // The confirmation dialog owns a frozen copy of the exact review and selection.
    // A competing edit, even to the same wallet, invalidates the displayed warning.
    suspend fun confirm(review: Review, choice: Choice, acknowledged: Boolean, walletVersion: Long = 0): Outcome =
        db.withTransaction {
            if (!isCurrent(review)) return@withTransaction Outcome.STALE
            val c = review.capture
            val wallet = counted(dao.policy(c.wallet) ?: WalletPolicy(c.wallet))
            if (choice.expense && wallet.version != walletVersion) return@withTransaction Outcome.STALE
            val selected = select(c, choice, BalancePolicy(wallet.unknown, wallet.negative),
                if (wallet.zeroOpening) wallet.net else null)
            when (selected.check) {
                Check.BLOCKED -> return@withTransaction Outcome.BLOCKED
                Check.UNKNOWN, Check.NEGATIVE -> if (!acknowledged) return@withTransaction Outcome.WARNING
                Check.OK -> Unit
            }
            val operation = newId()
            selected.voucher?.let { voucher ->
                dao.upsertPolicy(wallet.copy(version = wallet.version + 1))
                val id = newId()
                dao.addUse(Consumption(review.id, "expense", operation, id))
                post(Entry(id, c.expenseTitle.trim(), parseDay(c.businessDate).toString(), c.capturedAt, c.zone,
                    if (c.income) "other" else c.category, c.wallet, createdAt = Instant.now().toString(), income = c.income), voucher)
            }
            selected.plan?.let { plan ->
                val id = newId()
                dao.addUse(Consumption(review.id, "task", operation, id))
                dao.addTask(Task(id, plan.title, c.zone))
                dao.addOccurrence(Occurrence(newId(), id, plan.slotKey, plan.date.toString(), plan.time?.toString(), false))
            }
            keepRemaining(review.copy(capture = c.copy(
                expenseOpen = c.expenseOpen && !choice.expense,
                taskOpen = c.taskOpen && !choice.task,
            )))
            Outcome.SAVED
        }
}
