package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.*

internal fun LazyListScope.cloudAssistant(vm: AccountModel, session: CloudState, fa: Boolean) {
    val enabled = !vm.busy && !vm.deferWrites && session.edits.isEmpty() && !session.taskPending
    val scope = "${session.origin}/${session.ownerId}/${session.workspaceId}"
    item {
        var open by remember(scope) { mutableStateOf(false) }
        TextButton(onClick = { open = !open }) {
            Text(if (fa) "دستیار متنی ابری" else "Cloud text assistant")
        }
        if (open) Block(Mint) {
            val presentation = assistantPresentation(scope)
            AssistantStyle(fa, session.drafts.count { it.ready }, session.drafts.count { !it.ready },
                presentation, scope)
            val composer = scope + "/" + session.closureSessionId
            val text = vm.composer(composer)
            var captured by remember(scope) { mutableStateOf(false) }
            if (captured) Text(assistantReply(presentation, fa, AssistantReply.REVIEW))
            Text(if (fa) "متن برای ساخت پیش‌نویس به سرور همراه ارسال می‌شود. بدون تأیید شما کار یا هزینه ثبت نمی‌شود."
                else "Send text to the Hamrah server to create suggestions. Tasks and expenses require approval.")
            OutlinedTextField(text, { if (it.length <= 4000) vm.compose(composer, it) }, modifier = Modifier.fillMaxWidth(),
                enabled = !vm.busy, maxLines = 5, label = { Text(if (fa) "کار یا هزینه" else "Task or expense") })
            Button(enabled = enabled && text.isNotBlank(), onClick = {
                captured = false
                vm.run(onSuccess = { vm.compose(composer, ""); captured = true }) { captureText(session, text, fa) }
            }) { Text(if (fa) "ارسال برای پیش‌نمایش" else "Send for preview") }
            if (!presentation.hideTools) key(scope, fa) {
                OnlineVoice(vm, session, fa, enabled, text) { vm.compose(composer, it) }
                key(composer, text, session.revision, enabled) {
                    ModelSuggestion(vm, session, fa, enabled, text) { vm.compose(composer, it) }
                }
                key(composer, session.revision, session.finance.epoch) {
                    ChangeReview(vm, session, fa, enabled)
                }
            }
        }
    }
    val groups = session.drafts.groupBy { it.capture }.values.toList()
    items(groups, key = { "draft-" + it.first().capture }) { pair ->
        key(scope, pair) {
            val editors = remember { mutableStateMapOf<String, Boolean>() }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { row ->
                    key(row.id) {
                        DraftCard(vm, session, fa, row, pair, enabled,
                            pair.canApproveTogether(editors.isNotEmpty()) && row == pair.last()) { open ->
                            if (open) editors[row.id] = true else editors.remove(row.id)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DraftCard(vm: AccountModel, session: CloudState, fa: Boolean, row: CloudDraft,
                      siblings: List<CloudDraft>, enabled: Boolean,
                      allowPair: Boolean, editing: (Boolean) -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    val task = row.intent == "CreateTask"
    val presentation = assistantPresentation("${session.origin}/${session.ownerId}/${session.workspaceId}")
    val fields = if (task) listOf("title" to t("عنوان", "Title"), "dueDate" to t("تاریخ میلادی", "Date"),
        "dueTime" to t("ساعت", "Time")) else listOf("amount" to t("مبلغ", "Amount"),
        "accountId" to t("حساب", "Account"), "categoryId" to t("دسته", "Category"))
    var field by remember { mutableStateOf(row.missing.firstOrNull()) }
    var confirmation by remember(session.revision) { mutableStateOf("") }
    Block(if (row.ready) Mint else Amber) {
        Text(if (task) t("پیشنهاد کار", "Suggested task") else t("پیشنهاد هزینه", "Suggested expense"))
        Text(row.description(session.finance))
        if (!row.ready) Text(assistantReply(presentation, fa, AssistantReply.CLARIFY))
        if (row.missing.isNotEmpty()) Text(t("تکمیل کن", "Complete") + " · " +
            fields.filter { it.first in row.missing }.joinToString("، ") { it.second })
        if (enabled) {
            Select(fields, field.orEmpty()) {
                field = if (field == it) null else it
                editing(field != null)
            }
            val key = field
            if (key != null) {
                val money = key == "amount"
                var raw by remember(key) { mutableStateOf(row.data[key].orEmpty()) }
                var toman by remember(key) { mutableStateOf(false) }
                if (key == "accountId" || key == "categoryId") {
                    val options = if (key == "accountId") session.finance.accounts
                        else session.finance.categories.filter { it.kind == "expense" }
                    Select(options.map { it.id to it.name }, raw) { raw = it }
                    if (options.isEmpty()) Text(t("ابتدا در بخش مالی حساب یا دسته بساز.", "Create the account or category in Finance first."))
                } else {
                    if (key == "dueDate") DateField(raw, fa) { raw = it }
                    else OutlinedTextField(raw, { raw = it }, singleLine = true,
                        label = { Text(when (key) {
                            "dueTime" -> "HH:mm"
                            else -> fields.toMap()[key].orEmpty()
                        }) })
                    if (money) Select(listOf("r" to t("ریال", "IRR"), "t" to t("تومان", "Toman")),
                        if (toman) "t" else "r") { toman = it == "t" }
                }
                val replacement = if (money) financeAmount(raw, toman, false) else raw.trim()
                Button(enabled = !replacement.isNullOrBlank() && replacement != row.data[key], onClick = {
                    vm.run { changeDraft(session, row, key, requireNotNull(replacement)) }
                }) { Text(t("اصلاح پیش‌نویس", "Update suggestion")) }
                TextButton(onClick = { field = null; editing(false) }) { Text(t("بستن ویرایش", "Close editor")) }
            } else if (row.ready) {
                Button(onClick = { confirmation = "single" }) {
                    Text(t("بررسی همین مورد", "Review this item"))
                }
                if (allowPair)
                    OutlinedButton(onClick = { confirmation = "both" }) {
                        Text(t("بررسی هر دو", "Review both"))
                    }
            }
            TextButton(onClick = { confirmation = "dismiss" }) { Text(t("رد پیشنهاد", "Dismiss suggestion")) }
        }
    }
    if (confirmation.isEmpty()) return
    val dismiss = confirmation == "dismiss"
    val selected = if (confirmation == "both") siblings else listOf(row)
    AlertDialog(
        onDismissRequest = { confirmation = "" },
        title = { Text(if (dismiss) t("رد پیشنهاد؟", "Dismiss suggestion?") else t("ثبت شود؟", "Confirm selection?")) },
        text = { Text(selected.joinToString("\n") { it.description(session.finance) }) },
        confirmButton = {
            Button(enabled = enabled && (confirmation != "both" || allowPair), onClick = {
                confirmation = ""
                vm.run {
                    if (dismiss) changeDraft(session, row)
                    else confirmDraft(session, *selected.toTypedArray())
                }
            }) { Text(t("تأیید", "Confirm")) }
        },
        dismissButton = { TextButton(onClick = { confirmation = "" }) { Text(t("انصراف", "Cancel")) } }
    )
}
