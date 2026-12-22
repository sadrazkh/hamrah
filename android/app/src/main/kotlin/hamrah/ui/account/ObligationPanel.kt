package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.formatDay
import java.text.NumberFormat
import java.util.Locale
import org.json.JSONObject

@Composable
internal fun ObligationPanel(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean) {
    key(session.ownerId, session.origin, session.workspaceId, session.revision, session.finance.epoch, enabled) {
        ObligationContent(vm, session, fa, enabled)
    }
}

@Composable
private fun ObligationContent(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean) {
    fun t(p: String, e: String) = if (fa) p else e
    val format = remember(fa) { NumberFormat.getIntegerInstance(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH) }
    fun money(value: Long) = if (value % 10 == 0L)
        format.format(value / 10) + t(" تومان", " Toman")
    else format.format(value) + t(" ریال", " IRR")
    val ledger = session.finance
    val labels = mapOf("lend" to t("قرض دادن","Lend"), "borrow" to t("قرض گرفتن","Borrow"),
        "repay" to t("بازپرداخت","Repay"), "collect" to t("وصول","Collect"),
        "reversal" to t("برگشت","Reversal"))
    val wallets = ledger.accounts.map { it.id to it.name }
    val costs = ledger.categories.filter { it.kind == "expense" }.map { it.id to it.name }
    val check = t("چک وصول‌شده","Cleared check")
    val cash = t("پرداخت مستقیم","Direct payment")
    val feeLabel = t("کارمزد","Fee")
    val interestLabel = t("بهره","Interest")
    fun heading(row: CloudObligation) = listOf(row.title,
        if (row.kind == "receivable") t("طلب","Receivable") else t("بدهی","Loan"),
        if (row.state == "cancelled") t("لغوشده","Cancelled") else if (row.state == "settled")
            t("تسویه‌شده","Settled") else t("مانده","Outstanding") + " " + money(row.outstanding)
    ).joinToString(" · ")
    var expanded by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<CloudObligation?>(null) }
    var review by remember { mutableStateOf<Pair<JSONObject,String>?>(null) }
    val row = selected
    val checked = review
    TextButton(onClick = { expanded = !expanded; review = null; selected = null; adding = false }) {
        Text(t("طلب‌ها و وام‌ها","Receivables and loans") + " · " + ledger.obligations.count { it.state == "open" })
    }
    if (!expanded) return
    if (!enabled) Text(t("برای ثبت به اینترنت وصل شوید و عملیات قبلی را تمام کنید.",
        "Go online and finish pending operations before posting."))
    if (checked != null) {
        Text(checked.second)
        Button(enabled = enabled, onClick = {
            review = null
            vm.run { postFinance(session, checked.first, checked.second) }
        }) { Text(t("تأیید نهایی","Confirm")) }
        TextButton(onClick = { review = null }) { Text(t("بازگشت","Back")) }
        return
    }
    if (row == null && !adding) {
        Button(enabled = enabled && wallets.isNotEmpty(), onClick = { adding = true }) {
            Text(t("ثبت طلب یا وام","New receivable or loan"))
        }
        if (wallets.isEmpty()) Text(t("ابتدا حساب بسازید.","Create a wallet first."))
        ledger.obligations.forEach {
            TextButton(onClick = { selected = it }) { Text(heading(it)) }
        }
        return
    }
    if (row != null) {
        Text(heading(row))
        Text(t("اصل اولیه","Original principal") + " · " + money(row.amount))
    }
    if (enabled && (row == null || row.state == "open")) {
        var kind by remember { mutableStateOf(row?.kind ?: "receivable") }
        var title by remember { mutableStateOf(row?.title.orEmpty()) }
        var wallet by remember { mutableStateOf("") }
        var method by remember { mutableStateOf("cash") }
        var unit by remember { mutableStateOf("toman") }
        var amount by remember { mutableStateOf("") }
        var fee by remember { mutableStateOf("") }
        var feeId by remember { mutableStateOf("") }
        var interest by remember { mutableStateOf("") }
        var interestId by remember { mutableStateOf("") }
        if (row == null) {
            Select(listOf("receivable" to labels.getValue("lend"), "borrowing" to labels.getValue("borrow")),kind) { kind = it }
            OutlinedTextField(title,{ title = it.take(120) },singleLine = true,
                label = { Text(t("عنوان یا طرف حساب","Title or counterparty")) })
        } else {
            Select(listOf("cash" to cash, "clearedCheck" to check),method) { method = it }
            Text(t("چک را فقط بعد از وصول ثبت کنید.","Only record a check after it clears."))
        }
        Text(t("حساب","Wallet"))
        Select(wallets,wallet) { wallet = it }
        Select(listOf("toman" to t("تومان","Toman"),"rial" to t("ریال","IRR")),unit) { unit = it }
        OutlinedTextField(amount,{ amount = it.take(20) },singleLine = true,
            label = { Text(t("اصل مبلغ","Principal")) })
        if (row?.kind == "borrowing") {
            OutlinedTextField(fee,{ fee = it.take(20) },singleLine = true,label = { Text(feeLabel) })
            if (fee.isNotBlank()) Select(costs,feeId) { feeId = it }
            OutlinedTextField(interest,{ interest = it.take(20) },singleLine = true,label = { Text(interestLabel) })
            if (interest.isNotBlank()) Select(costs,interestId) { interestId = it }
            if (fee.isNotBlank() || interest.isNotBlank())
                Text(t("برای هر هزینه دستهٔ جدا انتخاب کنید.","Choose a distinct expense category for each charge."))
        }
        fun parse(raw: String) = if (raw.isBlank()) 0L else financeAmount(raw, unit == "toman", false)?.toLong()
        val principal = parse(amount)
        val charge = parse(fee)
        val extra = parse(interest)
        val action = if (row == null) (if (kind == "borrowing") "borrow" else "lend")
            else (if (kind == "borrowing") "repay" else "collect")
        if (row != null && principal != null && principal > row.outstanding)
            Text(t("مبلغ بیش از مانده است.","Principal exceeds the outstanding amount."))
        val valid = wallet.isNotBlank() && title.isNotBlank() && principal != null && principal > 0 &&
            (row == null || principal <= row.outstanding) && charge != null && extra != null &&
            charge <= Long.MAX_VALUE - principal && extra <= Long.MAX_VALUE - principal - charge &&
            (charge == 0L || feeId.isNotBlank()) &&
            (extra == 0L || interestId.isNotBlank() && (charge == 0L || feeId != interestId))
        Button(enabled = valid, onClick = {
            val value = requireNotNull(principal)
            val feeValue = requireNotNull(charge)
            val interestValue = requireNotNull(extra)
            val cmd = obligationPayment(row,kind,title,wallet,value,method,feeValue,feeId,interestValue,interestId)
            val summary = listOfNotNull(labels[action], title, wallets.single { it.first == wallet }.second,
                if (method == "cash") cash else check, money(value),
                if (feeValue > 0) "$feeLabel · ${costs.single { it.first == feeId }.second} · ${money(feeValue)}" else null,
                if (interestValue > 0) "$interestLabel · ${costs.single { it.first == interestId }.second} · ${money(interestValue)}" else null,
                t("جمع","Total") + " " + money(value + feeValue + interestValue),
                row?.let { t("ماندهٔ جدید","Remaining") + " " + money(it.outstanding - value) })
            review = cmd to summary.joinToString(" · ")
        }) { Text(t("بررسی","Review") + " " + labels[action]) }
    }
    row?.history?.forEach { allocation ->
        val summary = listOfNotNull(labels[allocation.action],
            wallets.find { it.first == allocation.account }?.second,
            if (allocation.method == "clearedCheck") check else cash,
            allocation.date.takeIf { it.isNotBlank() }?.let { formatDay(it,fa) },
            money(allocation.amount), "$feeLabel ${money(allocation.fee)}", "$interestLabel ${money(allocation.interest)}")
            .joinToString(" · ")
        Text(summary)
        if (enabled && row.reversible(allocation)) TextButton(onClick = {
            review = row.reverse(allocation) to (t("برگشت همهٔ ردیف‌ها در تاریخ اصلی","Reverse all lines on the original date") +
                " · " + heading(row) + " · " + summary)
        }) { Text(t("بررسی برگشت","Review reversal")) }
    }
    TextButton(onClick = { selected = null; adding = false }) { Text(t("بازگشت","Back")) }
}
