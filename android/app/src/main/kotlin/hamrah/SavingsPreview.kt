package hamrah

import hamrah.finance.UnitOfMoney
import java.math.BigInteger
import java.text.NumberFormat
import java.util.Locale

/** Detached savings display for totals already supplied by Finance. */
internal object SavingsPreview {
    data class Snapshot(
        val targetIrr: String,
        val postedIrr: String,
        val hidden: Boolean = false,
        val allocationStale: Boolean = false,
    )

    sealed interface View {
        val canConfirm: Boolean

        data object Hidden : View {
            override val canConfirm = false
        }

        data class Visible(
            val reached: Boolean,
            val target: String,
            val posted: String,
            val remaining: String,
            override val canConfirm: Boolean,
        ) : View
    }

    private val canonicalRials = Regex("0|-?[1-9][0-9]*")
    private val maxTarget = BigInteger.valueOf(Long.MAX_VALUE)

    fun display(snapshot: Snapshot, fa: Boolean, unit: UnitOfMoney): View {
        if (snapshot.hidden) return View.Hidden
        val target = rials(snapshot.targetIrr)
        require(target.signum() > 0 && target <= maxTarget) { "Invalid savings target" }
        val posted = rials(snapshot.postedIrr)
        val remaining = (target - posted).max(BigInteger.ZERO)
        val formatter = NumberFormat.getIntegerInstance(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH)
        return View.Visible(
            reached = posted >= target,
            target = format(target, fa, unit, formatter),
            posted = format(posted, fa, unit, formatter),
            remaining = format(remaining, fa, unit, formatter),
            canConfirm = !snapshot.allocationStale,
        )
    }

    private fun rials(value: String): BigInteger {
        require(canonicalRials.matches(value)) { "Expected whole rial amount" }
        return value.toBigInteger()
    }

    // Follow the existing Android display policy for amounts with rial remainders.
    private fun format(value: BigInteger, fa: Boolean, unit: UnitOfMoney, formatter: NumberFormat): String {
        val showToman = unit == UnitOfMoney.TOMAN && value.mod(BigInteger.TEN) == BigInteger.ZERO
        val amount = if (showToman) value / BigInteger.TEN else value
        val suffix = if (showToman) {
            if (fa) "تومان" else "tomans"
        } else {
            if (fa) "ریال" else "rials"
        }
        return formatter.format(amount) + " " + suffix
    }
}
