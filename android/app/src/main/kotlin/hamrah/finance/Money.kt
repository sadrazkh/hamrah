package hamrah.finance

enum class UnitOfMoney(val factor: Long) { TOMAN(10L), RIAL(1L) }
enum class Policy { ALLOW, WARN, BLOCK }
enum class Check { OK, UNKNOWN, NEGATIVE, BLOCKED }
enum class Side { DEBIT, CREDIT }

data class Line(val account: String, val side: Side, val amount: Long) {
    init { require(amount > 0) }
}

data class Voucher(val debit: Line, val credit: Line) {
    init {
        require(debit.side == Side.DEBIT && credit.side == Side.CREDIT)
        require(debit.amount == credit.amount && debit.account != credit.account)
    }

    fun reversed() = Voucher(credit.copy(side = Side.DEBIT), debit.copy(side = Side.CREDIT))

    companion object {
        fun expense(category: String, wallet: String, amount: Long) = Voucher(
            Line("expense/$category", Side.DEBIT, amount), Line("asset/$wallet", Side.CREDIT, amount)
        )
        fun income(wallet: String, amount: Long) = Voucher(
            Line("asset/$wallet", Side.DEBIT, amount), Line("income/other", Side.CREDIT, amount)
        )
    }
}

data class BalancePolicy(
    val unknown: Policy = Policy.WARN,
    val negative: Policy = Policy.WARN,
) {
    fun check(balance: Long?, amount: Long): Check {
        require(amount > 0)
        if (balance != null && balance >= amount) return Check.OK
        return when (if (balance == null) unknown else negative) {
            Policy.ALLOW -> Check.OK
            Policy.BLOCK -> Check.BLOCKED
            Policy.WARN -> if (balance == null) Check.UNKNOWN else Check.NEGATIVE
        }
    }
}

fun asciiDigits(text: String): String = buildString {
    for (c in text) append(
        when (c) {
            in '۰'..'۹' -> '0' + (c - '۰')
            in '٠'..'٩' -> '0' + (c - '٠')
            else -> c
        }
    )
}

sealed class MoneyResult {
    data class Valid(val irr: Long) : MoneyResult()
    data object Invalid : MoneyResult()
    data object Overflow : MoneyResult()
    data object Ambiguous : MoneyResult()
}

private val whole = Regex("""(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)""")

fun parseAmount(text: String, unit: UnitOfMoney?, scale: Long = 1): MoneyResult {
    require(scale == 1L || scale == 1000L || scale == 1000000L)
    val raw = asciiDigits(text.trim()).replace('٬', ',')
    if (!whole.matches(raw)) return MoneyResult.Invalid
    val number = raw.replace(",", "").toLongOrNull() ?: return MoneyResult.Overflow
    if (number == 0L) return MoneyResult.Invalid
    if (unit == null) return MoneyResult.Ambiguous
    val factor = unit.factor * scale
    if (number > Long.MAX_VALUE / factor) return MoneyResult.Overflow
    return MoneyResult.Valid(number * factor)
}
