package hamrah.storage

import androidx.room.withTransaction
import hamrah.assistant.Capture
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.confirmation.select
import hamrah.finance.Check
import hamrah.finance.BalancePolicy
import hamrah.finance.Voucher
import hamrah.planning.parseDay
import java.time.Instant
import java.security.SecureRandom
import java.util.UUID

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
) {
    fun policy(id: String) = policies.find { it.wallet == id } ?: WalletPolicy(id)
}

// Only an unknown opening or an explicit zero is supported in the guest ledger.
// With expense-only entries, a known zero always falls below zero on a new purchase.
fun WalletPolicy.guard(amount: Long) =
    BalancePolicy(unknown, negative).check(if (zeroOpening) 0L else null, amount)

enum class Outcome { SAVED, STALE, WARNING, BLOCKED }

class GuestStore(private val db: GuestDb) {
    private val dao = db.guest()

    suspend fun home(): Home = db.withTransaction {
        if (dao.workspace() == null) dao.addWorkspace(Workspace(1, newId()))
        Home(dao.drafts().map { Review(it.id, it.version, it.data) }, dao.purchases(), dao.agenda(), dao.policies(), dao.dues().filterNot { it.cancelled })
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
        val policy = dao.policy(wallet) ?: WalletPolicy(wallet)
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
        if (previous !in dao.purchases()) return@withTransaction Outcome.STALE
        val before = dao.entry(previous.id) ?: return@withTransaction Outcome.STALE
        val policy = dao.policy(before.wallet) ?: return@withTransaction Outcome.STALE
        if (policy.version != walletVersion) return@withTransaction Outcome.STALE
        when (policy.guard(amount)) {
            Check.BLOCKED -> return@withTransaction Outcome.BLOCKED
            Check.UNKNOWN, Check.NEGATIVE -> if (!acknowledged) return@withTransaction Outcome.WARNING
            Check.OK -> Unit
        }
        val time = Instant.now().toString()
        val original = Voucher.expense(before.category, before.wallet, previous.amountIrr)
        post(before.copy(id = newId(), kind = "reversal", previous = before.id, createdAt = time), original.reversed())
        post(before.copy(id = newId(), kind = "replacement", previous = before.id, createdAt = time),
            Voucher.expense(before.category, before.wallet, amount))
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
            val wallet = dao.policy(c.wallet) ?: WalletPolicy(c.wallet)
            if (choice.expense && wallet.version != walletVersion) return@withTransaction Outcome.STALE
            val selected = select(c, choice, BalancePolicy(wallet.unknown, wallet.negative),
                if (wallet.zeroOpening) 0L else null)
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
                post(Entry(id, c.expenseTitle.trim(), parseDay(c.businessDate).toString(), c.capturedAt, c.zone, c.category, c.wallet,
                    createdAt = Instant.now().toString()), voucher)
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
