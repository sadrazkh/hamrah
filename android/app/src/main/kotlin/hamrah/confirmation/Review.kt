package hamrah.confirmation

import hamrah.assistant.Capture
import hamrah.finance.BalancePolicy
import hamrah.finance.Check
import hamrah.finance.Voucher
import hamrah.planning.Plan
import hamrah.planning.parseDay
import hamrah.planning.parsePlan

data class Review(val id: String, val version: Long, val capture: Capture)
enum class Choice(val expense: Boolean, val task: Boolean) {
    BOTH(true, true), TASK(false, true), EXPENSE(true, false)
}

data class Selection(val voucher: Voucher?, val plan: Plan?, val check: Check)

fun select(c: Capture, choice: Choice, policy: BalancePolicy = BalancePolicy(), balance: Long? = null): Selection {
    val voucher = if (choice.expense) {
        require(c.expenseOpen && c.expenseTitle.isNotBlank() && parseDay(c.businessDate) != null)
        val amount = requireNotNull(c.amount)
        if (c.income) Voucher.income(c.wallet, amount) else Voucher.expense(c.category, c.wallet, amount)
    } else null
    val plan = if (choice.task) {
        require(c.taskOpen)
        requireNotNull(parsePlan(c.taskTitle, c.dueDate, c.dueTime))
    } else null
    // Received money never takes the account below zero.
    return Selection(voucher, plan, voucher?.takeUnless { c.income }?.let { policy.check(balance, it.credit.amount) } ?: Check.OK)
}
