package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import hamrah.sync.*
import hamrah.ui.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.math.BigInteger

@Composable
internal fun BudgetPanel(session: CloudState, start: String, end: String, fa: Boolean) {
    if (session.ownerId.isNullOrBlank() || session.workspaceId.isNullOrBlank() || session.origin.isBlank()) return
    fun t(p: String, e: String) = if (fa) p else e
    val context = LocalContext.current.applicationContext
    val store = remember { BudgetStore(SealedStorage(context, "budget-v1.bin", "hamrah.budget.v1"), session) }
    val scope = rememberCoroutineScope()
    var limits by remember { mutableStateOf<Map<String, Long>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    suspend fun applyChange(block: suspend () -> Map<String, Long>) {
        saving = true
        failed = false
        try {
            limits = block()
            editing = false
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        } finally {
            saving = false
        }
    }
    LaunchedEffect(store) { applyChange { store.load() } }
    val error = t("دسترسی به بودجه ممکن نشد. دوباره تلاش کن.", "Budget storage unavailable. Try again.")
    if (failed && !editing) {
        Text(error)
        TextButton(onClick = { scope.launch { applyChange { store.load() } } }, enabled = !saving) {
            Text(t("تلاش دوباره", "Retry"))
        }
    }
    val caps = limits ?: return
    val ledger = session.finance
    val expenses = ledger.categories.filter { it.kind == "expense" }.associateBy { it.id }
    if (expenses.isEmpty() && caps.isEmpty()) return
    val progress = remember(ledger, start, end, caps) { ledger.budgets(start, end, caps) }
    TextButton(onClick = {
        selected = expenses.keys.firstOrNull() ?: caps.keys.first()
        deleting = false
        editing = true
    }, enabled = !saving) { Text(t("بودجهٔ ماهانهٔ این دستگاه", "Monthly budgets on this device")) }
    val unknown = t("دستهٔ حذف‌شده", "Missing category")
    if (caps.isNotEmpty()) {
        Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((id, cap) in caps) {
                val value = progress[id]
                Block(if (value?.near == true) Amber else Mint) {
                    Text((expenses[id]?.name ?: unknown) + " · " + t("سقف", "Limit") + " " + price(BigInteger.valueOf(cap), fa))
                    if (value != null) {
                        Text(t("هزینه", "Spent") + " " + price(value.spent, fa) + " · " + value.percent + "%")
                        LinearProgressIndicator(progress = { value.percent.min(BigInteger.valueOf(100)).toInt() / 100f },
                            modifier = Modifier.fillMaxWidth())
                        if (value.exhausted) Text(t("به سقف بودجه رسیده‌ای.", "Budget reached or exceeded."))
                        else if (value.near) Text(t("به سقف بودجه نزدیک شده‌ای.", "Approaching the limit."))
                    }
                    TextButton(onClick = { selected = id; deleting = false; editing = true }, enabled = !saving) {
                        Text(t("ویرایش یا حذف", "Edit or remove"))
                    }
                }
            }
        }
    }
    if (!editing) return
    val category = selected ?: return
    val current = caps[category]
    val initialToman = current == null || current % 10 == 0L
    var toman by remember(category) { mutableStateOf(initialToman) }
    var amount by remember(category) { mutableStateOf(current?.let { if (initialToman) it / 10 else it }?.toString().orEmpty()) }
    val limit = financeAmount(amount, toman, false)?.toLong()
    val allowed = if (deleting) current != null else category in expenses && limit != null && limit != current
    AlertDialog(
        onDismissRequest = { if (!saving) editing = false },
        title = { Text(t("بودجهٔ ماهانه", "Monthly budget")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(t("سقف هر ماه تکرار می‌شود و فقط روی همین دستگاه می‌ماند. هشدار از ۸۰٪ فقط در گزارش نمایش داده می‌شود.",
                    "Limits recur monthly on this device only. Alerts from 80% appear only in the report."))
                if (deleting) Text((expenses[category]?.name ?: unknown) +
                    t(" · بودجه حذف شود؟", " · Remove this budget?"))
                else {
                    if (!saving) Select(expenses.map { it.key to it.value.name }, category) { selected = it }
                    if (category in expenses) {
                        OutlinedTextField(amount, { amount = it }, singleLine = true, enabled = !saving,
                            label = { Text(t("سقف هزینه", "Spending limit")) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                        if (!saving) Select(listOf("t" to t("تومان", "Toman"), "r" to t("ریال", "IRR")),
                            if (toman) "t" else "r") { toman = it == "t" }
                        if (limit != null) Text(price(BigInteger.valueOf(limit), fa))
                        else if (amount.isNotBlank()) Text(t("مبلغ مثبت و معتبر وارد کن.", "Enter a valid positive amount."))
                    }
                    if (current != null) TextButton(onClick = { deleting = true }, enabled = !saving) {
                        Text(t("حذف سقف", "Remove limit"))
                    }
                }
                if (failed) Text(error)
            }
        },
        confirmButton = {
            Button(enabled = allowed && !saving, onClick = {
                val next = if (deleting) null else requireNotNull(limit)
                scope.launch { applyChange { store.update(category, next) } }
            }) { Text(if (deleting) t("تأیید حذف", "Confirm removal") else t("ذخیره", "Save")) }
        },
        dismissButton = {
            TextButton(onClick = { editing = false }, enabled = !saving) { Text(t("انصراف", "Cancel")) }
        }
    )
}
