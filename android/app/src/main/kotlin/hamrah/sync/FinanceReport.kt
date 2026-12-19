package hamrah.sync

import android.icu.util.Calendar
import android.icu.util.TimeZone
import android.icu.util.ULocale
import hamrah.storage.newId
import org.json.JSONObject
import java.math.BigInteger
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal val policyModes = listOf("warn", "block", "allow")

data class CloudPolicy(
    val id: String, val version: String, val unknown: String, val negative: String, val known: Boolean,
    val opened: String?
) {
    fun command(unknown: String, negative: String, opening: String? = null, date: String? = null): JSONObject {
        require(unknown in policyModes && negative in policyModes)
        require((opening == null) == (date == null))
        val data = JSONObject().put("unknownPolicy", unknown).put("negativePolicy", negative)
        if (opening != null) {
            require(!known && financeAmount(opening, false, true) == opening && validFinanceDay(requireNotNull(date)))
            data.put("openingAmount", opening).put("openingDate", date)
        }
        return JSONObject().put("entityId", id).put("type", "SetBalancePolicy").put("operationId", newId())
            .put("baseVersion", version).put("payload", data)
    }
}

internal fun validFinanceDay(value: String) = runCatching {
    val parsed = LocalDate.parse(value)
    parsed.year in 1900..2200 && parsed.toString() == value
}.getOrDefault(false)

internal fun financePeriod(period: String, fa: Boolean, now: Instant = Instant.now()): Pair<String, String> {
    if (period == "all") return "1900-01-01" to "2200-12-31"
    val zone = ZoneId.of("Asia/Tehran")
    val calendar = Calendar.getInstance(TimeZone.getTimeZone(zone.id),
        ULocale(if (fa) "fa_IR@calendar=persian" else "en_US@calendar=gregorian"))
    calendar.timeInMillis = now.toEpochMilli()
    fun day() = Instant.ofEpochMilli(calendar.timeInMillis).atZone(zone).toLocalDate().toString()
    var end = day()
    calendar.set(Calendar.DAY_OF_MONTH, 1)
    if (period == "previous") {
        calendar.add(Calendar.DAY_OF_MONTH, -1)
        end = day()
        calendar.set(Calendar.DAY_OF_MONTH, 1)
    } else if (period == "year") calendar.set(Calendar.MONTH, 0)
    return day() to end
}

data class FinanceLine(val account: String, val name: String, val kind: String, val day: String, val delta: BigInteger)
data class FinanceMovement(val name: String, val amount: BigInteger, val low: BigInteger?, val day: String?)
data class FinanceGroup(val name: String, val income: Boolean, val amount: BigInteger)
data class FinanceReport(
    val income: BigInteger, val expense: BigInteger,
    val groups: List<FinanceGroup>, val movement: List<FinanceMovement>
)
internal fun CloudFinanceState.report(start: String, end: String): FinanceReport {
    require(validFinanceDay(start) && validFinanceDay(end) && start <= end)
    val movements = lines.filter { it.day <= end }.groupBy { it.account }
    val groups = mutableListOf<FinanceGroup>()
    val zero = BigInteger.ZERO
    for (legs in movements.values) {
        val account = legs.first()
        if (account.kind !in listOf("expense", "income")) continue
        val income = account.kind == "income"
        val sum = legs.filter { it.day >= start }.sumOf { it.delta }
        if (sum != zero) groups += FinanceGroup(account.name, income, if (income) -sum else sum)
    }
    val cash = accounts.map { wallet ->
        val changes = sortedMapOf<String, BigInteger>()
        var balance = zero
        for (leg in movements[wallet.id].orEmpty()) {
            if (leg.day < start) balance += leg.delta
            else changes[leg.day] = (changes[leg.day] ?: zero) + leg.delta
        }
        val opened = wallet.policy?.opened
        if (opened != null && opened <= start) changes.putIfAbsent(start, zero)
        var lowest: BigInteger? = null
        var date: String? = null
        val initial = balance
        for ((day, delta) in changes) {
            balance += delta
            if (opened != null && day >= opened && balance < (lowest ?: zero)) {
                lowest = balance
                date = day
            }
        }
        FinanceMovement(wallet.name, balance - initial, lowest, date)
    }
    return FinanceReport(groups.filter { it.income }.sumOf { it.amount },
        groups.filterNot { it.income }.sumOf { it.amount }, groups.sortedByDescending { it.amount }, cash)
}
