package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import hamrah.R
import hamrah.assistant.IncomeOffer
import hamrah.composition.AccountModel
import hamrah.planning.parseDay
import hamrah.sync.*
import hamrah.ui.*
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONObject

private val actions = listOf(
    "expense" to R.string.expense, "income" to R.string.finance_income, "transfer" to R.string.finance_transfer,
    "wallet" to R.string.finance_wallet, "category" to R.string.finance_category
)

private fun entryLabel(kind: String) = when (kind) {
    "expense" -> R.string.expense
    "income" -> R.string.finance_income
    "transfer" -> R.string.finance_transfer
    "opening" -> R.string.opening
    "change" -> R.string.finance_change
    "void" -> R.string.finance_void
    else -> R.string.finance_other
}

internal fun LazyListScope.cloudFinance(vm: AccountModel, session: CloudState, fa: Boolean) {
    val ledger = session.finance
    val enabled = !vm.busy && !session.taskPending && !ledger.pending && !session.hasQueue &&
        (session.edits.isEmpty() || vm.deferWrites)
    item {
        Column {
            if (session.edits.isNotEmpty() || ledger.pending) Text(if (fa) "ثبت‌های در انتظار در مانده و گزارش نیستند."
                else "Pending changes are excluded from balances and reports.")
            ReportPanel(session, fa)
            SavingsPanel(vm, session, fa, enabled && !vm.deferWrites && session.edits.isEmpty())
            CloudDues(vm, session, fa, enabled && !vm.deferWrites)
            ObligationPanel(vm, session, fa, enabled && !vm.deferWrites)
        }
    }
    item {
        val review = ledger.review
        if (review != null) Block(Amber) {
            Heading(if (review.code == "balance.unknown") R.string.warning else R.string.negative_title)
            Text(review.wallet)
            Text(review.summary)
            Button(onClick = { vm.run { reviewFinance(session, review, true) } }, enabled = !vm.busy) {
                Text(stringResource(R.string.cloud_accept_warning))
            }
            TextButton(onClick = { vm.run { reviewFinance(session, review, false) } }, enabled = !vm.busy) {
                Text(stringResource(R.string.cancel))
            }
        } else if (ledger.pending) Block(Amber) {
            Text(stringResource(R.string.finance_pending))
            Button(onClick = vm::refreshCloud, enabled = !vm.busy) { Text(stringResource(R.string.finance_check)) }
        } else {
            var editing by remember { mutableStateOf(false) }
            Button(onClick = { editing = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.finance_new))
            }
            if (editing) FinanceDialog(vm, session, fa, null, null) { editing = false }
        }
    }
    items(ledger.accounts) { wallet ->
        Block(Mint) {
            Text(wallet.name, color = Pine)
            if (!wallet.known) Text(stringResource(R.string.warning))
            Text(stringResource(R.string.finance_entry,
                stringResource(if (wallet.known) R.string.finance_balance else R.string.finance_movement),
                price(wallet.net, fa)))
            WalletSettings(vm, session, wallet, enabled, fa)
        }
    }
    item { Heading(R.string.finance_history) }
    items(ledger.entries, key = { "finance-" + it.id }) { row ->
        Block {
            Text(stringResource(R.string.finance_entry, stringResource(entryLabel(row.kind)), price(row.amount, fa)))
            if (row.title.isNotBlank()) Text(row.title)
            Text(row.accounts, color = Muted)
            Text(formatDay(row.date, fa), color = Muted)
            if (row.kind in setOf("expense", "income", "transfer")) {
                var edit by remember { mutableStateOf<String?>(null) }
                Row {
                    for (mode in listOf("change", "void")) TextButton(onClick = { edit = mode }, enabled = enabled) {
                        Text(stringResource(entryLabel(mode)))
                    }
                }
                edit?.let { mode -> FinanceDialog(vm, session, fa, row, mode) { edit = null } }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Choices(label: Int, choices: List<Pair<String, String>>, selected: String, onChange: (String) -> Unit) {
    Text(stringResource(label))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        choices.forEach { (id, name) ->
            FilterChip(selected == id, onClick = { onChange(id) }, label = { Text(name) })
        }
    }
}

/** What the composer hands to the finance form: an income read on this device, and the way back when it is not one. */
internal class IncomeReview(val offer: IncomeOffer, val composer: String, val decline: () -> Unit)

/**
 * The one finance form. [income] fills it from an assistant message. [start] opens it for an account or an income
 * category that such an income still needs.
 */
@Composable
internal fun FinanceDialog(vm: AccountModel, session: CloudState, fa: Boolean, entry: FinanceEntry?,
                           edit: String?, income: IncomeReview? = null, start: String? = null, close: () -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    val ledger = session.finance
    val offer = income?.offer
    var mode by remember { mutableStateOf(edit ?: start ?: if (offer != null) "income" else if (ledger.accounts.isEmpty()) "wallet" else "expense") }
    var need by remember { mutableStateOf<String?>(null) }
    val category = mode == "category"
    val wallet = mode == "wallet"
    val create = category || wallet
    val transfer = mode == "transfer"
    val cancel = mode == "void"
    val sale = mode == "income" || mode == "expense"
    var kind by remember(mode) { mutableStateOf(if (!category) "cash" else if (start != null) "income" else "expense") }
    var name by remember(mode) { mutableStateOf(offer?.title.orEmpty()) }
    fun written(irr: Long) = if (irr % 10 == 0L) "${irr / 10}" to "toman" else "$irr" to "rial"
    val known = offer?.irr?.let(::written)
    var amount by remember(mode) { mutableStateOf(known?.first.orEmpty()) }
    var unit by remember(mode) { mutableStateOf(known?.second ?: "toman") }
    var day by remember { mutableStateOf(offer?.day.orEmpty()) }
    val today = LocalDate.now(ZoneId.of("Asia/Tehran"))
    val received = parseDay(day)?.takeIf { it <= today }
    var pickedSource by remember(mode) { mutableStateOf("") }
    var pickedTarget by remember(mode, pickedSource) { mutableStateOf("") }
    var review by remember(mode, vm.deferWrites, session.ownerId, session.origin, session.workspaceId, session.revision, ledger.epoch) { mutableStateOf<Pair<JSONObject, String>?>(null) }
    val from = ledger.accounts
    // The only account or category of a message's income is suggested. With several, the person chooses.
    fun List<FinanceAccount>.sole() = if (offer == null) "" else singleOrNull()?.id.orEmpty()
    val source = pickedSource.ifEmpty { from.sole() }
    val to = if (transfer) from.filter { it.id != source } else ledger.categories.filter { it.kind == mode }
    val target = pickedTarget.ifEmpty { to.sole() }
    val irr = financeAmount(amount, unit == "toman", wallet)
    val missing = (sale || transfer) && (from.isEmpty() || to.isEmpty() || transfer && from.size < 2)
    val ready = (offer == null || received != null) && (!create || name.isNotBlank()) && (cancel || category || wallet && amount.isBlank() || irr != null) &&
        (!(sale || transfer) || from.any { it.id == source } && to.any { it.id == target })
    val title = stringResource(actions.find { it.first == mode }?.second ?: entryLabel(mode))
    val kindName = stringResource(when (kind) {
        "cash" -> R.string.cash
        "bank" -> R.string.bank
        else -> entryLabel(kind)
    })
    val amountLabel = irr?.let { price(it.toBigInteger(), fa) } ?: if (wallet) stringResource(R.string.warning) else null
    val old = entry?.let { listOf(stringResource(entryLabel(it.kind)), price(it.amount, fa), it.title,
        it.accounts, formatDay(it.date, fa)).filter(String::isNotBlank).joinToString(" · ") }
    val summary = listOfNotNull(title, old, kindName.takeIf { create }, name.trim().ifEmpty { null },
        received?.takeIf { offer != null }?.let { formatDay(it.toString(), fa) },
        from.find { it.id == source }?.name, to.find { it.id == target }?.name, amountLabel).joinToString(" · ")
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (offer != null && review == null) t("درآمد از پیام تو", "Income from your message") else
            stringResource(if (review != null) R.string.finance_review else if (edit != null) entryLabel(mode)
                else if (start != null) actions.first { it.first == mode }.second else R.string.finance_new)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (review != null) {
                    Text(review!!.second)
                    if (vm.deferWrites) Text(stringResource(R.string.cloud_defer_hint))
                    Text(stringResource(if (cancel) R.string.finance_void_hint else R.string.finance_notice))
                } else {
                    if (offer != null) {
                        Text(t("هنوز چیزی ثبت نشده است و متن پیام سر جایش می‌ماند.", "Nothing is saved yet and your message stays in the box."))
                        if (offer.rest.isNotEmpty()) Text(t("این بخش در این فرم نیست و در کادر دستیار می‌ماند: ",
                            "Not in this form. This part stays in the assistant box: ") + offer.rest.joinToString(" · "))
                        // The usual place of this message is covered by the dialog.
                        if (vm.problem != 0) Text(stringResource(vm.problem), color = MaterialTheme.colorScheme.error)
                    } else if (edit == null && start == null) Options(actions, mode) { mode = it }
                    if (old != null) Text(old)
                    if (create) Options(if (wallet) listOf("cash" to R.string.cash, "bank" to R.string.bank)
                        else actions.take(2), kind) { kind = it }
                    if (sale || transfer) {
                        if (offer != null) {
                            if (from.isEmpty()) Need(t("هنوز حساب نقدی یا بانکی نداری.", "You have no cash or bank account yet."),
                                t("ساخت حساب", "Create account"), fa, vm) { need = "wallet" }
                            if (to.isEmpty()) Need(t("هنوز دستهٔ درآمد نداری.", "You have no income category yet."),
                                t("ساخت دستهٔ درآمد", "Create income category"), fa, vm) { need = "category" }
                        } else if (missing) Text(stringResource(R.string.finance_need))
                        Choices(if (transfer) R.string.finance_source else R.string.cloud_wallet,
                            from.map { it.id to it.name }, source) { pickedSource = it }
                        Choices(if (transfer) R.string.finance_target else R.string.cloud_category,
                            to.map { it.id to it.name }, target) { pickedTarget = it }
                    }
                    if (create || sale) OutlinedTextField(name, { if (it.length <= if (create) 120 else 500) name = it },
                        singleLine = true, label = { Text(stringResource(if (create) R.string.finance_name else R.string.finance_note)) })
                    if (offer != null) {
                        DateField(day, fa, name = t("روز دریافت", "Day received")) { day = it }
                        DayShortcuts(day, pastDays(today, fa), fa, true) { day = it }
                        if (received == null) Text(stringResource(R.string.invalid_income_day), color = MaterialTheme.colorScheme.error)
                        if (amount.isBlank()) {
                            Text(if (offer.choices.isEmpty()) t("مبلغ چقدر بود؟", "What was the amount?")
                                else t("منظورت کدام مبلغ بود؟", "Which amount did you mean?"))
                            for (value in offer.choices) OutlinedButton(onClick = { written(value).let { amount = it.first; unit = it.second } }, Modifier.fillMaxWidth()) {
                                Text(price(value.toBigInteger(), fa))
                            }
                        }
                    }
                    if (!cancel && !category) {
                        Options(listOf("toman" to R.string.toman, "rial" to R.string.rial), unit) { unit = it }
                        OutlinedTextField(amount, { amount = it }, singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            label = { Text(stringResource(if (wallet) R.string.opening else R.string.amount)) })
                        if (wallet) Text(stringResource(R.string.finance_opening))
                        if (amount.isNotBlank() && irr == null)
                            Text(stringResource(R.string.invalid_amount), color = MaterialTheme.colorScheme.error)
                    }
                    if (income != null) TextButton(enabled = !vm.busy, onClick = { close(); income.decline() }) {
                        Text(t("درآمد نیست، پیشنهاد کار یا هزینه بگیر", "Not income, get task or expense suggestions"))
                    }
                }
            }
        },
        confirmButton = {
            Button(enabled = ready && !vm.busy && !session.taskPending && !ledger.pending, onClick = {
                val accepted = review
                if (accepted != null) {
                    if (income != null) vm.recordIncome(session, accepted.first, accepted.second, income.composer, income.offer)
                    else vm.run { postFinance(session, accepted.first, accepted.second, vm.deferWrites) }
                    close()
                } else {
                    val payload = JSONObject()
                    val type = when {
                        create -> {
                            payload.put("name", name.trim()).put("kind", kind)
                            if (wallet && irr != null) payload.put("openingAmount", irr)
                            "CreateAccount"
                        }
                        entry != null -> {
                            payload.put("effectiveEntryId", entry.id)
                            if (cancel) "CancelEntry" else "CorrectEntry"
                        }
                        transfer -> {
                            payload.put("fromAccountId", source).put("toAccountId", target)
                            "Transfer"
                        }
                        else -> {
                            payload.put("accountId", source).put("categoryId", target)
                            if (name.isNotBlank()) payload.put("description", name.trim())
                            if (mode == "expense") "RecordExpense" else "RecordIncome"
                        }
                    }
                    if (!create && !cancel) payload.put("amount", irr)
                    review = financeCommand(type, payload, entry, day = received.takeIf { offer != null }) to summary
                }
            }) { Text(stringResource(if (review == null) R.string.review else R.string.finance_submit)) }
        },
        dismissButton = {
            TextButton(onClick = { if (review == null) close() else review = null }) {
                Text(stringResource(if (review == null) R.string.cancel else R.string.back))
            }
        }
    )
    // The income stays open underneath, so nothing that was chosen or corrected there is lost.
    need?.let { FinanceDialog(vm, session, fa, null, null, start = it) { need = null } }
}

@Composable
private fun Need(text: String, action: String, fa: Boolean, vm: AccountModel, create: () -> Unit) {
    Text(if (!vm.deferWrites) text else text + if (fa) " ساختنش به اینترنت نیاز دارد." else " Creating one needs a connection.")
    OutlinedButton(onClick = create, Modifier.fillMaxWidth(), enabled = !vm.busy && !vm.deferWrites) { Text(action) }
}
