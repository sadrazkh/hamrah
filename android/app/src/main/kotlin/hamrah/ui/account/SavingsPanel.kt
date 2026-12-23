package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import hamrah.SavingsPreview
import hamrah.composition.AccountModel
import hamrah.finance.UnitOfMoney
import hamrah.sync.*

@Composable
internal fun SavingsPanel(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean) {
    val goals = session.finance.savings
    if (goals.isEmpty()) return
    fun t(p: String, e: String) = if (fa) p else e
    val scope = "${session.origin}/${session.ownerId}/${session.workspaceId}"
    val prefs = LocalContext.current.getSharedPreferences("saving-visibility", 0)
    var hidden by remember(scope) { mutableStateOf(prefs.getStringSet(scope, null).orEmpty().toSet()) }
    var expanded by remember(scope) { mutableStateOf(false) }
    var toman by remember(scope) { mutableStateOf(true) }
    var reveal by remember(scope) { mutableStateOf(false) }
    TextButton(onClick = { expanded = !expanded }) { Text(t("هدف‌های پس‌انداز", "Savings goals")) }
    if (!expanded) return
    if (vm.deferWrites) Text(t("آفلاین · آخرین وضعیت همگام‌شده", "Offline · Last synced values"))
    Select(listOf("r" to "IRR", "t" to t("تومان", "Tomans")), if (toman) "t" else "r") { toman = it == "t" }
    if (goals.any { it.id in hidden }) TextButton(onClick = { reveal = !reveal }) {
        Text(if (reveal) t("پنهان‌کردن موارد مخفی", "Conceal hidden goals") else t("نمایش موارد مخفی", "Show hidden goals"))
    }
    for (goal in goals) key(scope, goal.id) {
        val concealed = goal.id in hidden
        if (!concealed || reveal) {
            val view = SavingsPreview.display(SavingsPreview.Snapshot(goal.target, goal.progress), fa,
                if (toman) UnitOfMoney.TOMAN else UnitOfMoney.RIAL) as SavingsPreview.View.Visible
            HorizontalDivider()
            Text("${goal.project} · ${goal.title}")
            Text(t("هدف", "Target") + " · " + view.target)
            Text(t("تخصیص‌یافته", "Allocated") + " · " + view.posted)
            Text(t("باقی‌مانده", "Remaining") + " · " + view.remaining)
            TextButton(onClick = {
                hidden = if (concealed) hidden - goal.id else hidden + goal.id
                prefs.edit { putStringSet(scope, hidden) }
            }) { Text(if (concealed) t("بازگرداندن", "Unhide") else t("مخفی‌کردن", "Hide")) }
            if (goal.archived) Text(t("بایگانی‌شده", "Archived"))
            else if (!concealed) key(session.revision, session.finance.epoch, session.closureSessionId, enabled) {
                AllocationEditor(vm, session, goal, fa, enabled)
            }
        }
    }
}

@Composable
private fun AllocationEditor(vm: AccountModel, session: CloudState, goal: CloudSaving, fa: Boolean, enabled: Boolean) {
    fun t(p: String, e: String) = if (fa) p else e
    var editing by remember { mutableStateOf(false) }
    var account by remember { mutableStateOf(goal.account.orEmpty()) }
    var line by remember { mutableStateOf<SavingLine?>(null) }
    var amount by remember { mutableStateOf("") }
    var review by remember { mutableStateOf<SavingChoice?>(null) }
    val wallet = session.finance.accounts.find { it.id == account }
    if (goal.account != null) Text(wallet?.name.orEmpty())
    val bind = goal.account == null
    TextButton(enabled = enabled, onClick = { editing = !editing }) {
        Text(if (bind) t("اتصال حساب", "Bind account") else t("تخصیص از ثبت‌های موجود", "Allocate existing posting"))
    }
    if (!editing) return
    Text(t("این کار پول جابه‌جا نمی‌کند.", "This does not move money."))
    if (bind) {
        Select(session.finance.accounts.map { it.id to it.name }, account) { account = it }
    } else {
        var search by remember { mutableStateOf("") }
        OutlinedTextField(search, { search = it; line = null; amount = "" }, singleLine = true,
            label = { Text(t("تاریخ یا شناسهٔ ثبت", "Posting date or ID")) })
        val options = goal.lines.filter { it.date.contains(search) || it.id.contains(search) }
        if (options.isEmpty()) Text(t("ثبت قابل تخصیص نیست.", "No eligible posting."))
        if (options.size > 10) Text(t("ده نتیجهٔ اول", "First ten matches"))
        Select(options.take(10).map {
            it.id to "${it.date} · ${if (it.debit) "+" else "-"}${it.available} IRR · ${it.id.takeLast(8)}"
        }, line?.id.orEmpty()) { id -> line = options.single { it.id == id }; amount = "" }
        if (line != null) OutlinedTextField(amount, { amount = it }, singleLine = true,
            label = { Text(t("مبلغ تخصیص به ریال", "Allocation amount in IRR")) })
    }
    val magnitude = financeAmount(amount, false, false)
    val choice = SavingChoice(goal, account, line, magnitude)
    Button(enabled = enabled && wallet != null && (bind || (line != null && magnitude != null &&
        magnitude.toBigInteger() <= requireNotNull(line).available)), onClick = { review = choice }) {
        Text(t("بررسی", "Review"))
    }
    val selected = review ?: return
    val posting = selected.line
    AlertDialog(
        onDismissRequest = { review = null },
        title = { Text(if (bind) t("تأیید اتصال حساب", "Confirm account binding") else t("تأیید تخصیص", "Confirm allocation")) },
        text = {
            Text(listOfNotNull("${goal.project} · ${goal.title} · ${goal.target} IRR", wallet?.name,
                posting?.let { "${it.date} · ${it.id.takeLast(8)} · ${selected.signed} IRR" },
                t("بدون انتقال وجه", "No money transfer")).joinToString("\n"))
        },
        confirmButton = {
            Button(enabled = enabled && choice == selected, onClick = {
                review = null
                editing = false
                vm.run { saveAllocation(session, selected) }
            }) { Text(t("تأیید", "Confirm")) }
        },
        dismissButton = { TextButton(onClick = { review = null }) { Text(t("انصراف", "Cancel")) } }
    )
}
