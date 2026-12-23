package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.finance.asciiDigits
import hamrah.storage.DueKind
import hamrah.storage.DuePlan
import hamrah.storage.paymentDay
import hamrah.sync.*
import hamrah.ui.dueDates
import hamrah.ui.dueLabel
import hamrah.ui.price
import org.json.JSONObject

@Composable
internal fun CloudDues(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean) {
    fun t(p: String, e: String) = if (fa) p else e
    val ledger = session.finance
    var open by remember(session.workspaceId) { mutableStateOf(false) }
    TextButton(onClick = { open = !open }) {
        Text(t("اقساط، چک و اجاره", "Installments, checks and rent") + " · " + ledger.dues.size)
    }
    if (!open) return
    key(session.workspaceId, session.origin, session.ownerId, ledger.epoch, session.revision, enabled) {
        val today = paymentDay()
        val kinds = listOf("installment" to t("قسط","Installment"), "rent" to t("اجاره","Rent"),
            "check" to t("چک پرداختی","Outgoing check"))
        var adding by remember { mutableStateOf(false) }
        var selected by remember { mutableStateOf<CloudDue?>(null) }
        var review by remember { mutableStateOf<Pair<JSONObject,String>?>(null) }
        val checked = review
        val slot = selected
        if (!enabled) Text(t("ثبت به اتصال و پایان عملیات قبلی نیاز دارد.", "Online only. Finish pending operations first."))
        if (checked != null) {
            Text(checked.second)
            Button(enabled = enabled, onClick = {
                review = null
                vm.run { postFinance(session, checked.first, checked.second) }
            }) { Text(t("تأیید نهایی","Confirm")) }
            TextButton(onClick = { review = null }) { Text(t("بازگشت","Back")) }
        } else if (adding) {
            var title by remember { mutableStateOf("") }
            var amount by remember { mutableStateOf("") }
            var kind by remember { mutableStateOf("installment") }
            var count by remember { mutableStateOf("12") }
            var first by remember { mutableStateOf(today) }
            var skip by remember { mutableStateOf(false) }
            var calendar by remember { mutableStateOf<String?>(null) }
            val repeat = calendar ?: if (fa) "persian" else "gregorian"
            val persian = repeat == "persian"
            Select(kinds,kind) { kind = it }
            OutlinedTextField(title,{ title = it.take(100) },singleLine = true,label = { Text(t("عنوان","Title")) })
            OutlinedTextField(amount,{ amount = it.take(20) },singleLine = true,label = { Text(t("مبلغ هر پرداخت به تومان","Each payment in toman")) })
            OutlinedTextField(first,{ first = asciiDigits(it).take(11) },singleLine = true,label = { Text(t("تاریخ میلادی","First date") + " YYYY-MM-DD") })
            if (kind != "check") {
                OutlinedTextField(count,{ count = asciiDigits(it).take(4) },singleLine = true,label = { Text(t("تعداد ماهانه","Monthly payments") + " 1–120") })
                Text(t("تقویم تکرار","Recurrence calendar"))
                Select(listOf("persian" to t("شمسی","Persian"), "gregorian" to t("میلادی","Gregorian")),repeat) { calendar = it }
                FilterChip(skip, { skip = !skip }, { Text(t("رد ماه کوتاه به جای آخر ماه","Skip short months instead of using last day")) })
            }
            val plan = DuePlan(title.trim(),DueKind.valueOf(kind.uppercase()),financeAmount(amount,true,false)?.toLong() ?: 0L,
                first,if (kind == "check") 1 else count.toIntOrNull() ?: 0, skip && kind != "check", persian)
            val dates = plan.days()
            val each = price(plan.amountIrr.toBigInteger(),fa)
            val label = kinds.first { it.first == kind }.second
            if (dates.isNotEmpty()) Text(dueDates(dates,persian,fa))
            Button(enabled = dates.isNotEmpty(), onClick = {
                review = scheduleCommand(plan) to (t("برنامه بدون ثبت هزینه","Schedule without spending") +
                    " · $label · ${plan.title} · ${dates.size} × $each\n" + dates.joinToString(" · ") { dueLabel(it,persian,fa) })
            }) { Text(t("بررسی برنامه","Review schedule")) }
            TextButton(onClick = { adding = false }) { Text(t("بازگشت","Back")) }
        } else if (slot != null) {
            val text = "${slot.title} · ${slot.day} · ${price(slot.amount.toBigInteger(),fa)}"
            Text(text)
            slot.originalDay?.let { Text(t("تاریخ اولیه","Original date") + " · $it") }
            var later by remember(slot) { mutableStateOf("") }
            OutlinedTextField(later, { later = asciiDigits(it).take(11) }, singleLine = true,
                label = { Text(t("تاریخ جدید پس از سررسید","Later date") + " YYYY-MM-DD") })
            val defer = slot.deferReview(later, fa)
            TextButton(enabled = defer != null, onClick = {
                defer?.let { review = it.first to "${it.second} · $text → $later" }
            }) { Text(t("بررسی تعویق","Review deferral")) }
            slot.futureReview(ledger.dues, fa)?.let { future ->
                TextButton(onClick = { review = future.first to "$text\n${future.second}" }) {
                    Text(t("بررسی لغو این نوبت و نوبت‌های باز بعدی","Review cancellation of this and later open occurrences"))
                }
            }
            val categories = ledger.categories.filter { it.kind == "expense" }
            var wallet by remember { mutableStateOf("") }
            var category by remember { mutableStateOf("") }
            Text(t("حساب و دستهٔ هزینه را انتخاب یا ایجاد کنید.", "Select or create a wallet and expense category."))
            Select(ledger.accounts.map { it.id to it.name },wallet) { wallet = it }
            Select(categories.map { it.id to it.name },category) { category = it }
            val from = ledger.accounts.find { it.id == wallet }
            val target = categories.find { it.id == category }
            if (from != null && target != null) Button(onClick = {
                review = dueCommand(slot,wallet,category) to (t("ثبت پرداخت واقعی امروز","Record actual payment today") +
                    " $today · $text · ${from.name} · ${target.name}")
            }) { Text(t("بررسی پرداخت","Review payment")) }
            TextButton(onClick = {
                review = dueCommand(slot) to (t("لغو فقط این نوبت","Cancel only this occurrence") + " · $text")
            }) { Text(t("لغو نوبت","Cancel occurrence")) }
            TextButton(onClick = { selected = null }) { Text(t("بازگشت","Back")) }
        } else {
            Button(enabled = enabled,onClick = { adding = true }) { Text(t("برنامه پرداخت جدید","New payment schedule")) }
            var limit by remember { mutableIntStateOf(8) }
            ledger.dues.take(limit).forEach { due ->
                TextButton(enabled = enabled,onClick = { selected = due }) {
                    val label = kinds.find { it.first == due.kind }?.second.orEmpty()
                    val urgent = if (due.day <= today) t("سررسید شده","Due") else ""
                    Text("$label · ${due.title} · ${due.number}/${due.total} · ${due.day} $urgent · ${price(due.amount.toBigInteger(),fa)}")
                }
            }
            if (limit < ledger.dues.size) TextButton(onClick = { limit += 8 }) { Text(t("بیشتر","More")) }
        }
    }
}
