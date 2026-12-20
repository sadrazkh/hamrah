package hamrah.ui.account

import android.icu.text.DateFormat
import android.icu.util.ULocale
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.*
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date

private fun dateLabel(day: String, fa: Boolean): String {
    if (!fa) return day
    return DateFormat.getInstanceForSkeleton("yMMMMd", ULocale("fa_IR@calendar=persian")).format(
        Date.from(LocalDate.parse(day).atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant()))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Select(values: List<Pair<String, String>>, selected: String, change: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        values.forEach { (key, name) ->
            FilterChip(selected == key, { change(key) }, { Text(name) })
        }
    }
}

@Composable
internal fun ReportPanel(session: CloudState, fa: Boolean) {
    val ledger = session.finance
    fun t(p: String, e: String) = if (fa) p else e
    var show by remember { mutableStateOf(false) }
    TextButton(onClick = { show = !show }) {
        Text(t("گزارش درآمد و هزینه", "Income and expense report"))
    }
    if (!show) return
    var period by remember { mutableStateOf("month") }
    val today = LocalDate.now(ZoneId.of("Asia/Tehran"))
    val range = remember(period, fa, today) { financePeriod(period, fa) }
    var start by remember(period, fa, today) { mutableStateOf(range.first) }
    var end by remember(period, fa, today) { mutableStateOf(range.second) }
    Block(Mint) {
        Select(listOf("month" to t("ماه شمسی جاری", "Month to date"), "previous" to t("ماه قبل", "Previous month"),
            "year" to t("سال جاری", "Year to date"), "all" to t("همه", "All dates"), "custom" to t("دلخواه", "Custom")),
            period) { period = it }
        if (period == "custom") {
            OutlinedTextField(start, { start = it }, singleLine = true,
                label = { Text(t("از تاریخ میلادی", "From") + " · YYYY-MM-DD") })
            OutlinedTextField(end, { end = it }, singleLine = true,
                label = { Text(t("تا تاریخ میلادی", "Through") + " · YYYY-MM-DD") })
        }
        if (!validFinanceDay(start) || !validFinanceDay(end) || start > end) {
            Text(t("بازه را بررسی کنید.", "Check both dates."))
            return@Block
        }
        val report = remember(ledger, start, end) { ledger.report(start, end) }
        if (period != "all") Text(dateLabel(start, fa) + " – " + dateLabel(end, fa))
        val income = t("درآمد", "Income")
        val expense = t("هزینه", "Expense")
        Text(income + " · " + price(report.income, fa))
        Text(expense + " · " + price(report.expense, fa))
        Text(t("خالص درآمد پس از هزینه", "Income less expenses") + " · " + price(report.income - report.expense, fa))
        Text(t("مانده اولیه، اصل وام و مبلغ انتقال در درآمد و هزینه نیست. کارمزد هزینه است.",
            "Income and expenses exclude openings, loan principal and transfer principal. Fees count as expenses."), color = Muted)
        if (period == "month") key(session.origin, session.ownerId, session.workspaceId) {
            BudgetPanel(session, start, end, fa)
        }
        Column(Modifier.heightIn(max = 280.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (g in report.groups) {
                Text((if (g.income) income else expense) + " · " + g.name + " · " + price(g.amount, fa))
            }
            if (report.movement.isNotEmpty()) Text(t("خالص گردش حساب‌ها", "Account movement"), color = Pine)
            for (w in report.movement) {
                Text(w.name + " · " + price(w.amount, fa))
                if (w.low != null && w.day != null) Text(t("کمترین ماندهٔ منفی پایان روز", "Lowest negative day-end balance") +
                    " · " + price(w.low, fa) + " · " + dateLabel(w.day, fa))
            }
        }
    }
}

@Composable
internal fun WalletSettings(vm: AccountModel, session: CloudState, wallet: FinanceAccount, enabled: Boolean, fa: Boolean) {
    val policy = wallet.policy ?: return
    fun t(p: String, e: String) = if (fa) p else e
    val choices = listOf("warn" to t("هشدار و تأیید", "Warn and confirm"),
        "block" to t("جلوگیری از ثبت", "Block"), "allow" to t("اجازه بدون هشدار", "Allow without warning"))
    var editing by remember(wallet.id, policy.version, session.origin, session.finance.epoch) { mutableStateOf(false) }
    TextButton(onClick = { editing = true }, enabled = enabled && !vm.deferWrites) {
        Text(t("تنظیمات حساب", "Account settings"))
    }
    if (!editing) return
    var review by remember(session.revision) { mutableStateOf(false) }
    var unknown by remember { mutableStateOf(policy.unknown) }
    var negative by remember { mutableStateOf(policy.negative) }
    var opening by remember { mutableStateOf("") }
    var date by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Tehran")).toString()) }
    val irr = financeAmount(opening, false, true)
    val invalid = opening.isNotBlank() && (irr == null || !validFinanceDay(date))
    val changed = unknown != policy.unknown || negative != policy.negative || irr != null
    val first = t("مانده نامعلوم", "Unknown balance")
    val second = t("مانده منفی", "Negative balance")
    val amount = t("مانده اولیه به ریال، اختیاری و فقط یک بار", "Opening IRR, optional and set once")
    val summary = listOfNotNull(wallet.name, first, choices.toMap()[unknown], second, choices.toMap()[negative],
        irr?.let { t("مانده اولیه قطعی", "Final opening") + " · " + price(it.toBigInteger(), fa) + " · " + date })
        .joinToString(" · ")
    AlertDialog(
        onDismissRequest = { editing = false },
        title = { Text(wallet.name) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (review) Text(summary)
                else {
                    Text(first)
                    Select(choices, unknown) { unknown = it }
                    Text(second)
                    Select(choices, negative) { negative = it }
                    if (!wallet.known) {
                        OutlinedTextField(opening, { opening = it }, singleLine = true, label = { Text(amount) })
                        if (opening.isNotBlank()) OutlinedTextField(date, { date = it }, singleLine = true,
                            label = { Text(t("تاریخ میلادی", "Opening date") + " · YYYY-MM-DD") })
                        if (invalid) Text(t("مبلغ و تاریخ را بررسی کنید.", "Check amount and date."))
                    }
                }
            }
        },
        confirmButton = {
            Button(enabled = changed && !invalid && enabled && !vm.deferWrites, onClick = {
                if (review) {
                    val command = policy.command(unknown, negative, irr, date.takeIf { irr != null })
                    vm.run { postFinance(session, command, summary) }
                    editing = false
                } else review = true
            }) { Text(if (review) t("تأیید و ثبت", "Confirm and record") else t("بررسی", "Review")) }
        },
        dismissButton = { TextButton(onClick = { editing = false }) { Text(t("انصراف", "Cancel")) } }
    )
}
