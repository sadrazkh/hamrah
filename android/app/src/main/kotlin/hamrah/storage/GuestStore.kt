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

/** The fields a correction may change. An expense stays an expense and an income stays an income. */
data class Amendment(val title: String, val day: String, val category: String, val wallet: String, val amountIrr: Long)

val SavedExpense.amendment get() = Amendment(title, businessDate, category, wallet, amountIrr)

/** The wallet that a correction can take money from. Without a [next] state the record is deleted. */
fun SavedExpense.payer(next: Amendment?) = if (income || next == null) wallet else next.wallet

/** Only money that leaves a wallet needs an answer from that wallet's rule. A new title, day or category never does. */
fun SavedExpense.guard(next: Amendment?, payer: WalletPolicy): Check = when {
    next == null -> if (income) payer.guard(amountIrr) else Check.OK
    next.wallet != wallet -> payer.guard(if (income) amountIrr else next.amountIrr)
    next.amountIrr == amountIrr -> Check.OK
    else -> payer.guard(this, next.amountIrr)
}

/** Null when the changed fields cannot be stored. Unchanged fields of an old record are always accepted. */
fun SavedExpense.amend(title: String, day: String, category: String, wallet: String, amount: Long?): Amendment? {
    val name = if (title == this.title) title else title.trim().takeIf { it.length in 1..120 } ?: return null
    val date = if (day == businessDate) day else parseDay(day)?.toString()?.takeIf { it <= paymentDay() } ?: return null
    if (amount == null || amount <= 0 || wallet !in setOf("wallet", "bank")) return null
    if (category !in (if (income) setOf("other") else setOf("food", "transport", "other"))) return null
    return Amendment(name, date, category, wallet, amount)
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
        require((wallet == "wallet" || wallet == "bank") && parseDay(day)?.toString() == day)
        if (slot.cancelled || slot.paymentId != null || dao.due(slot.id) != slot || day > paymentDay())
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

    /**
     * Posted lines never change. The reversal repeats the current entry exactly and the replacement carries the new
     * fields under the same root, so history, a settled due and older amount corrections stay linked. [versions] holds
     * the reviewed policy version of each wallet involved.
     *
     * A null [next] deletes the record. The reversal then stands alone and ends the chain, and a due that the record
     * had paid opens again in the same transaction.
     */
    suspend fun correct(
        previous: SavedExpense, next: Amendment?, versions: Map<String, Long>, acknowledged: Boolean,
    ): Outcome = db.withTransaction {
        require(next == null || next != previous.amendment &&
            next == previous.amend(next.title, next.day, next.category, next.wallet, next.amountIrr))
        if (previous !in dao.money()) return@withTransaction Outcome.STALE
        val before = dao.entry(previous.id) ?: return@withTransaction Outcome.STALE
        val policies = setOf(previous.wallet, next?.wallet ?: previous.wallet).map { counted(dao.policy(it) ?: WalletPolicy(it)) }
        if (policies.any { it.version != versions[it.wallet] }) return@withTransaction Outcome.STALE
        when (previous.guard(next, policies.single { it.wallet == previous.payer(next) })) {
            Check.BLOCKED -> return@withTransaction Outcome.BLOCKED
            Check.UNKNOWN, Check.NEGATIVE -> if (!acknowledged) return@withTransaction Outcome.WARNING
            Check.OK -> Unit
        }
        val time = Instant.now().toString()
        fun voucher(row: Amendment) =
            if (before.income) Voucher.income(row.wallet, row.amountIrr) else Voucher.expense(row.category, row.wallet, row.amountIrr)
        post(before.copy(id = newId(), kind = "reversal", previous = before.id, createdAt = time),
            voucher(previous.amendment).reversed())
        if (next == null) settled(before.id)?.let { dao.updateDue(it.copy(paymentId = null)) }
        else post(before.copy(id = newId(), kind = "replacement", previous = before.id, createdAt = time, title = next.title,
            businessDate = next.day, category = next.category, wallet = next.wallet), voucher(next))
        for (policy in policies) dao.upsertPolicy(policy.copy(version = policy.version + 1))
        Outcome.SAVED
    }

    /** True when this money record, in any corrected form, is the payment of a scheduled due. */
    suspend fun settlesDue(id: String): Boolean = db.withTransaction { settled(id) != null }

    private suspend fun settled(id: String): DueSlot? {
        var root = dao.entry(id) ?: return null
        while (root.previous != null) root = dao.entry(requireNotNull(root.previous)) ?: return null
        return dao.dues().find { it.paymentId == root.id }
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
