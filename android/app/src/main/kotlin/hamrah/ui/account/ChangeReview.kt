package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.preview.*
import hamrah.sync.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import hamrah.ui.DateField

@Composable
internal fun ChangeReview(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean) {
    fun t(p: String, e: String) = if (fa) p else e
    var open by remember { mutableStateOf(false) }
    TextButton(onClick = { open = !open }) { Text(t("تغییر موارد قبلی", "Change existing items")) }
    if (!open) return
    var edits by remember { mutableStateOf(emptyList<AssistantEdit>()) }
    var review by remember { mutableStateOf<ChangeReceipt?>(null) }
    var waiting by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val ready = review
    if (ready != null) {
        val choices = ChangeScope(ready.id, ready.items.map {
            ChangeCandidate(it.id, it.version, ChangeText(it.before, it.before),
                ChangeDetail.Dismissal(ChangeText(it.before, it.before), ChangeText(it.after, it.after)))
        })
        var selection by remember(ready) { mutableStateOf(ChangeSelection(ready.id)) }
        Text(t("فقط موارد انتخاب‌شده اعمال می‌شوند.", "Only the selected changes will apply."))
        for (row in presentAssistantChanges(selection, choices, if (fa) ChangeLanguage.FA else ChangeLanguage.EN)) {
            FilterChip(selected = row.selected, enabled = enabled && row.selectable, onClick = {
                selection = reduceChangeSelection(selection, choices, ChangeIntent.Toggle(row.id, row.version))
            }, label = { Text(row.lines.joinToString("\n")) })
        }
        val ids = selection.selected.map { it.id }
        Button(enabled = enabled && ids.isNotEmpty(), onClick = {
            review = null
            vm.run { confirmChanges(session, ready, ids) }
        }) { Text(t("تأیید موارد انتخاب‌شده", "Confirm selected changes")) }
        TextButton(onClick = { review = null }) { Text(t("بازگشت", "Back")) }
        return
    }
    for (edit in edits) {
        Text(edit.summary())
        TextButton(enabled = !waiting, onClick = { edits = edits - edit }) {
            Text(t("حذف از فهرست بررسی", "Remove from review"))
        }
    }
    if (edits.size < 2 && !waiting) key(edits) {
        ChangePicker(session, edits, fa) { edits = edits + it }
    }
    if (edits.isNotEmpty()) Button(enabled = enabled && !waiting, onClick = {
        if (!waiting) {
            waiting = true
            failed = false
            scope.launch {
                try {
                    review = vm.inspectAssistant { previewChanges(session, edits) }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    failed = true
                } finally {
                    waiting = false
                }
            }
        }
    }) { Text(t("پیش‌نمایش تغییرات", "Preview changes")) }
    if (failed) Text(t("پیش‌نمایش در دسترس نیست. اطلاعات را تازه کنید.", "Preview unavailable. Refresh and review again."))
}

@Composable
private fun ChangePicker(session: CloudState, edits: List<AssistantEdit>, fa: Boolean, add: (AssistantEdit) -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    val used = edits.map { it.id }
    val payments = session.finance.entries.filter { it.kind == "expense" && it.root !in used }
    val tasks = session.tasks.distinctBy { it.taskId }.filter { it.taskVersion != null && it.taskId !in used }
    val drafts = session.drafts.filter { it.id !in used }
    var kind by remember { mutableStateOf("") }
    Select(buildList {
        if (drafts.isNotEmpty()) add("draft" to t("پیش‌نویس", "Draft"))
        if (tasks.isNotEmpty() && edits.none { it.type == "TrashTask" }) add("task" to t("کار", "Task"))
        if (payments.isNotEmpty() && edits.none { it.financial }) add("expense" to t("خرید", "Purchase"))
    }, kind) { kind = it }
    if (kind.isEmpty()) return
    key(kind) {
        val targets = when (kind) {
            "task" -> tasks.map { it.taskId to "${it.title} · ${it.date} ${it.time.orEmpty()}" }
            "expense" -> payments.map { it.root to "${it.title} · ${it.date} · ${it.amount} IRR · ${it.accounts}" }
            else -> drafts.map { it.id to (if (it.intent == "CreateTask") t("کار", "Task") else t("هزینه", "Expense")) +
                " · " + it.description(session.finance) }
        }
        var filter by remember { mutableStateOf("") }
        var id by remember { mutableStateOf("") }
        OutlinedTextField(filter, { filter = it; id = "" }, singleLine = true,
            label = { Text(t("جست‌وجو در همین فضا", "Search this workspace")) })
        val matches = targets.filter { it.second.contains(filter, ignoreCase = true) }
        if (matches.size > 10) Text(t("ده نتیجهٔ اول. جست‌وجو را دقیق‌تر کنید.", "First ten matches. Narrow your search."))
        Select(matches.take(10).map { it.first to "${it.second} · ${it.first.takeLast(8)}" }, id) { id = it }
        val before = matches.take(10).singleOrNull { it.first == id }?.second
        if (before != null) key(id) {
            val edit = when (kind) {
                "task" -> {
                    val task = tasks.single { it.taskId == id }
                    val label = if (task.recurring) t("انتقال کل مجموعه به زباله‌دان", "Trash entire series")
                        else t("انتقال کار به زباله‌دان", "Move task to trash")
                    Text(label)
                    AssistantEdit("TrashTask", id, requireNotNull(task.taskVersion),
                        mapOf("calendarVersion" to task.calendarVersion), before, label)
                }
                "expense" -> {
                    val payment = payments.single { it.root == id }
                    var mode by remember { mutableStateOf("") }
                    Select(listOf("correct" to t("اصلاح مبلغ", "Correct amount"),
                        "cancel" to t("برگشت خرید", "Reverse purchase")), mode) { mode = it }
                    Text(t("تغییر روی روز اصلی خرید اعمال می‌شود.", "Applies on the original purchase date."))
                    val effective = mapOf("effectiveEntryId" to payment.id)
                    when (mode) {
                        "cancel" -> AssistantEdit("CancelEntry", id, payment.version, effective,
                            before, t("برگشت خرید", "Reverse purchase"))
                        "correct" -> amountInput()?.takeIf { it != payment.amount.toString() }?.let {
                            AssistantEdit("CorrectEntry", id, payment.version,
                                effective + mapOf("amount" to it, "currency" to "IRR"), before, "$it IRR")
                        }
                        else -> null
                    }
                }
                else -> draftEdit(drafts.single { it.id == id }, before, session.finance, fa)
            }
            if (edit != null) OutlinedButton(onClick = { add(edit) }) {
                Text(t("افزودن به بررسی", "Add to review"))
            }
        }
    }
}

@Composable
private fun amountInput(): String? {
    var raw by remember { mutableStateOf("") }
    var unit by remember { mutableStateOf("") }
    OutlinedTextField(raw, { raw = it }, singleLine = true, label = { Text("IRR / تومان") })
    Select(listOf("r" to "IRR", "t" to "تومان"), unit) { unit = it }
    return if (unit.isEmpty()) null else financeAmount(raw, unit == "t", false)
}

@Composable
private fun draftEdit(row: CloudDraft, before: String, ledger: CloudFinanceState, fa: Boolean): AssistantEdit? {
    fun t(p: String, e: String) = if (fa) p else e
    val fields = if (row.intent == "CreateTask")
        listOf("title" to t("عنوان", "Title"), "dueDate" to t("تاریخ", "Date"), "dueTime" to "HH:mm")
    else listOf("amount" to t("مبلغ", "Amount"), "accountId" to t("حساب", "Account"),
        "categoryId" to t("دسته", "Category"))
    var field by remember { mutableStateOf(row.missing.firstOrNull().orEmpty()) }
    val dismiss = t("رد همین پیش‌نویس", "Dismiss this draft")
    Select(fields + ("dismiss" to dismiss), field) { field = it }
    if (field == "dismiss") return AssistantEdit("DismissDraftItem", row.id, row.version, emptyMap(), before, dismiss)
    if (field.isEmpty()) return null
    return key(field) {
        var raw by remember { mutableStateOf("") }
        val options = when (field) {
            "accountId" -> ledger.accounts
            "categoryId" -> ledger.categories.filter { it.kind == "expense" }
            else -> null
        }
        val value = when {
            field == "amount" -> amountInput()
            options != null -> {
                Select(options.map { it.id to it.name }, raw) { raw = it }
                raw
            }
            else -> {
                if (field == "dueDate") DateField(raw, fa) { raw = it }
                else OutlinedTextField(raw, { raw = it }, singleLine = true)
                raw.trim()
            }
        }
        if (value.isNullOrBlank() || value == row.data[field]) null
        else AssistantEdit("ReviseDraftItem", row.id, row.version,
            mapOf("field" to field, "mode" to "choice", "value" to value), before,
            fields.toMap()[field] + " · " + (options?.find { it.id == value }?.name ?: value) +
                if (field == "amount") " IRR" else "")
    }
}
