package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hamrah.R
import hamrah.assistant.Capture
import hamrah.assistant.unreadParts
import hamrah.composition.GuestModel
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.finance.MoneyResult
import hamrah.finance.Check
import hamrah.storage.guard
import hamrah.storage.SavedExpense
import hamrah.storage.WalletPolicy
import hamrah.finance.UnitOfMoney
import hamrah.finance.parseAmount
import hamrah.planning.parseDay
import hamrah.planning.parsePlan
import java.time.LocalDate
import java.time.ZoneId

@Composable
internal fun Editor(vm: GuestModel, draft: Review) {
    val c = draft.capture
    val enabled = !vm.busy
    val focus = LocalFocusManager.current
    // A day that has not happened yet cannot hold a completed expense.
    val spentOn = parseDay(c.businessDate)?.takeIf { it <= LocalDate.now(ZoneId.of(c.zone)) }
    val readyExpense = c.expenseOpen && c.amount != null && c.expenseTitle.isNotBlank() && spentOn != null
    val readyTask = c.taskOpen && parsePlan(c.taskTitle, c.dueDate, c.dueTime) != null
    val account = vm.home?.policy(c.wallet)
    val guard = if (c.income) Check.OK else c.amount?.let { account?.guard(it) } ?: Check.UNKNOWN
    var warning by remember(draft, account) { mutableStateOf<Choice?>(null) }
    var discard by remember(draft) { mutableStateOf<Choice?>(null) }

    fun edit(data: Capture) = vm.edit(draft.copy(capture = data))
    fun submit(option: Choice) {
        focus.clearFocus()
        if (option.expense && guard != Check.OK) warning = option else vm.confirm(draft, option, false)
    }

    Column(
        Modifier.widthIn(max = 680.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Feedback(vm)
        Heading(R.string.review_title)
        if ((c.expenseOpen && !readyExpense) || (c.taskOpen && !readyTask)) {
            Text(assistantReply(assistantPresentation(), vm.persian, AssistantReply.CLARIFY))
        }
        Block(Mint) { Text(c.text, color = Pine) }
        val unread = remember(c.text, c.expenseOpen, c.taskOpen) { unreadParts(c) }
        if (unread.isNotEmpty()) Text(stringResource(R.string.unread_parts, unread.joinToString(" · ")), color = Muted)
        if (c.expenseOpen) {
            Block {
                Heading(if (c.income) R.string.income else R.string.expense)
                Options(listOf("EXPENSE" to R.string.expense, "INCOME" to R.string.income), if (c.income) "INCOME" else "EXPENSE") {
                    val income = it == "INCOME"
                    if (enabled && income != c.income) edit(c.copy(income = income, category = "other"))
                }
                Field(c.expenseTitle, if (c.income) R.string.income_title else R.string.description, enabled) {
                    if (it.length <= 120) edit(c.copy(expenseTitle = it))
                }
                AmountPicker(c, vm.persian, enabled) { edit(c.copy(amount = it)) }
                Text(stringResource(if (c.income) R.string.suggested_account else R.string.suggested), color = Muted)
                Options(listOf("wallet" to R.string.cash, "bank" to R.string.bank), c.wallet) {
                    edit(c.copy(wallet = it))
                }
                if (!c.income) Options(
                    listOf("food" to R.string.food, "transport" to R.string.transit, "other" to R.string.misc), c.category
                ) { edit(c.copy(category = it)) }
                Field(c.businessDate, R.string.date, enabled, true) {
                    if (it.length <= 10) edit(c.copy(businessDate = it))
                }
                if (spentOn != null) {
                    Text(formatDay(spentOn.toString(), vm.persian) + " · " + c.zone, color = Pine)
                } else {
                    Text(stringResource(if (c.income) R.string.invalid_income_day else R.string.invalid_expense_day), color = MaterialTheme.colorScheme.error)
                }
                TextButton(onClick = { discard = Choice.EXPENSE }, enabled = enabled) {
                    Text(stringResource(R.string.dismiss_item))
                }
            }
        }
        if (c.taskOpen) {
            Block {
                Heading(R.string.task)
                Field(c.taskTitle, R.string.task_title, enabled) {
                    if (it.length <= 240) edit(c.copy(taskTitle = it))
                }
                Field(c.dueDate, R.string.date, enabled, true) {
                    if (it.length <= 10) edit(c.copy(dueDate = it))
                }
                Field(c.dueTime, R.string.time, enabled, true) {
                    if (it.length <= 5) edit(c.copy(dueTime = it))
                }
                val plan = parsePlan(c.taskTitle, c.dueDate, c.dueTime)
                if (plan != null) {
                    Text(formatDay(plan.date.toString(), vm.persian) + " · " + c.zone, color = Pine)
                } else {
                    Text(stringResource(R.string.invalid_plan), color = MaterialTheme.colorScheme.error)
                }
                TextButton(onClick = { discard = Choice.TASK }, enabled = enabled) {
                    Text(stringResource(R.string.dismiss_item))
                }
            }
        }
        if (readyTask && readyExpense) {
            Button(onClick = { submit(Choice.BOTH) }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.save_both))
            }
        }
        if (c.taskOpen) {
            OutlinedButton(onClick = { submit(Choice.TASK) }, enabled = enabled && readyTask, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(if (c.expenseOpen) R.string.only_task else R.string.save_task))
            }
        }
        if (c.expenseOpen && c.amount != null) {
            OutlinedButton(onClick = { submit(Choice.EXPENSE) }, enabled = enabled && readyExpense, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(when {
                    c.income -> if (c.taskOpen) R.string.only_income else R.string.save_income
                    c.taskOpen -> R.string.only_expense
                    else -> R.string.save_expense
                }))
            }
        }
        TextButton(onClick = { vm.keep() }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.save_later))
        }
        if (c.taskOpen && c.expenseOpen) {
            TextButton(onClick = { discard = Choice.BOTH }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.cancel))
            }
        }
    }

    warning?.let { choice ->
        AlertDialog(
            onDismissRequest = { warning = null },
            title = { Text(stringResource(when (guard) {
                Check.BLOCKED -> R.string.blocked_title
                Check.NEGATIVE -> R.string.negative_title
                else -> R.string.warning
            })) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(c.expenseTitle + " · " + stringResource(walletName(c.wallet)))
                    Text(price(requireNotNull(c.amount).toBigInteger(), vm.persian), fontSize = 23.sp, color = Pine)
                    if (choice.task) Text(c.taskTitle + " · " + c.dueDate + " " + c.dueTime)
                    Text(stringResource(when (guard) {
                        Check.BLOCKED -> R.string.blocked_message
                        Check.NEGATIVE -> R.string.negative_message
                        else -> R.string.warning_body
                    }))
                    if (choice.task) TextButton(onClick = { warning = null; submit(Choice.TASK) }) {
                        Text(stringResource(R.string.only_task))
                    }
                }
            },
            confirmButton = {
                if (guard != Check.BLOCKED) Button(onClick = { warning = null; vm.confirm(draft, choice, true) }, enabled = enabled) {
                    Text(stringResource(R.string.confirm))
                }
            },
            dismissButton = { TextButton(onClick = { warning = null }) { Text(stringResource(R.string.back)) } }
        )
    }

    discard?.let { choice ->
        AlertDialog(
            onDismissRequest = { discard = null },
            title = { Text(stringResource(R.string.discard_all)) },
            text = {
                Column {
                    if (choice.expense) Text(c.expenseTitle)
                    if (choice.task) Text(c.taskTitle)
                    Text(stringResource(R.string.discard_note))
                }
            },
            confirmButton = {
                Button(onClick = { discard = null; vm.discard(choice.expense, choice.task) }, enabled = enabled) {
                    Text(stringResource(R.string.discard))
                }
            },
            dismissButton = { TextButton(onClick = { discard = null }) { Text(stringResource(R.string.back)) } }
        )
    }
}

@Composable
private fun Field(value: String, name: Int, enabled: Boolean, numeric: Boolean = false, change: (String) -> Unit) {
    OutlinedTextField(
        value = value, onValueChange = change, enabled = enabled, modifier = Modifier.fillMaxWidth(),
        singleLine = true, label = { Text(stringResource(name)) },
        textStyle = LocalTextStyle.current.copy(textDirection = if (numeric) TextDirection.Ltr else TextDirection.Content),
    )
}

@Composable
private fun AmountPicker(c: Capture, fa: Boolean, enabled: Boolean, change: (Long?) -> Unit) {
    var custom by rememberSaveable { mutableStateOf(false) }
    var typed by rememberSaveable { mutableStateOf("") }
    var unit by rememberSaveable { mutableStateOf(UnitOfMoney.TOMAN) }
    val amount = c.amount
    val shortcut = (parseAmount(c.suggestedNumber, UnitOfMoney.TOMAN) as? MoneyResult.Valid)?.irr
    fun enterAmount() {
        unit = if (amount != null && amount % 10L != 0L) UnitOfMoney.RIAL else UnitOfMoney.TOMAN
        typed = amount?.let { (it / unit.factor).toString() }.orEmpty()
        custom = true
    }
    fun update(text: String, u: UnitOfMoney) {
        if (!enabled) return
        custom = true
        typed = text
        unit = u
        change((parseAmount(text, u) as? MoneyResult.Valid)?.irr)
    }
    if (custom || (amount == null && shortcut == null)) {
        OutlinedTextField(
            value = typed, onValueChange = { if (it.length <= 32) update(it, unit) },
            modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = enabled,
            label = { Text(stringResource(R.string.amount)) },
            textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            isError = typed.isNotEmpty() && amount == null,
        )
        Options(listOf("TOMAN" to R.string.toman, "RIAL" to R.string.rial), unit.name) {
            update(typed, UnitOfMoney.valueOf(it))
        }
        if (typed.isNotEmpty() && amount == null) {
            Text(stringResource(R.string.invalid_amount), color = MaterialTheme.colorScheme.error)
        }
    } else if (amount == null && shortcut != null) {
        Text(stringResource(R.string.prompt), color = Pine)
        // "250" often means 250 thousand. A number that already reaches a million does not.
        listOfNotNull((parseAmount(c.suggestedNumber, UnitOfMoney.TOMAN, 1000) as? MoneyResult.Valid)?.irr?.takeIf { shortcut < 10_000_000 }, shortcut)
            .forEach { value ->
                OutlinedButton(onClick = { change(value) }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                    Text(price(value.toBigInteger(), fa))
                }
            }
        TextButton(onClick = ::enterAmount, enabled = enabled) { Text(stringResource(R.string.other)) }
    } else {
        TextButton(onClick = ::enterAmount, enabled = enabled) { Text(stringResource(R.string.edit)) }
    }
    if (amount != null) Text(price(amount.toBigInteger(), fa), fontSize = 21.sp, color = Pine)
}

@Composable
internal fun Correction(vm: GuestModel, entry: SavedExpense, policy: WalletPolicy, close: () -> Unit) {
    val original = entry.amountIrr
    var unit by remember { mutableStateOf(if (original % 10 == 0L) UnitOfMoney.TOMAN else UnitOfMoney.RIAL) }
    var input by remember { mutableStateOf((original / unit.factor).toString()) }
    val amount = (parseAmount(input, unit) as? MoneyResult.Valid)?.irr
    val check = amount?.let { policy.guard(entry, it) } ?: Check.OK
    var warning by remember(policy.version, amount, unit) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(stringResource(R.string.correct)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(entry.title + " · " + formatDay(entry.businessDate, vm.persian))
                Text(stringResource(if (entry.income) R.string.original_income_day else R.string.original_day), color = Muted)
                Text(price(original.toBigInteger(), vm.persian), color = Pine)
                if (!warning) {
                    OutlinedTextField(
                        value = input, onValueChange = { if (it.length <= 32) input = it },
                        singleLine = true, label = { Text(stringResource(R.string.amount)) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr),
                        isError = amount == null
                    )
                    Options(listOf("TOMAN" to R.string.toman, "RIAL" to R.string.rial), unit.name) {
                        unit = UnitOfMoney.valueOf(it)
                    }
                }
                if (amount == null) {
                    Text(stringResource(R.string.invalid_amount), color = MaterialTheme.colorScheme.error)
                } else if (amount != original) {
                    Text(price(amount.toBigInteger(), vm.persian), color = Pine, fontSize = 21.sp)
                    if (check == Check.BLOCKED) Text(stringResource(
                        if (entry.income) R.string.blocked_correction else R.string.blocked_title
                    ))
                    if (warning) Text(stringResource(when {
                        check == Check.NEGATIVE -> if (entry.income) R.string.negative_correction else R.string.negative_message
                        entry.income -> R.string.unknown_correction
                        else -> R.string.warning_body
                    }))
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !vm.busy && amount != null && amount != original && check != Check.BLOCKED,
                onClick = {
                    if (check != Check.OK && !warning) warning = true
                    else {
                        vm.correct(entry, requireNotNull(amount), policy.version, warning)
                        close()
                    }
                }
            ) {
                Text(stringResource(if (warning) R.string.confirm else R.string.correct))
            }
        },
        dismissButton = {
            TextButton(onClick = { if (warning) warning = false else close() }) {
                Text(stringResource(if (warning) R.string.back else R.string.cancel))
            }
        }
    )
}
