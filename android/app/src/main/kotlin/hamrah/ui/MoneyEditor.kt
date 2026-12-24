package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hamrah.R
import hamrah.composition.GuestModel
import hamrah.finance.Check
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.parseAmount
import hamrah.storage.*
import java.time.LocalDate

@Composable
internal fun MoneyRow(entry: SavedExpense, fa: Boolean, enabled: Boolean, correct: () -> Unit) = Block {
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(entry.title, fontWeight = FontWeight.Bold)
        Text(price(entry.amountIrr.toBigInteger(), fa), color = Pine, fontSize = 19.sp)
        Text(moneyDetails(entry.amendment, entry.income, fa), color = Muted)
    }
    TextButton(onClick = correct, enabled = enabled, modifier = Modifier.names(correction(entry, fa), entry.title)) {
        Text(if (fa) "اصلاح" else "Correct")
    }
}

@Composable
private fun moneyDetails(row: Amendment, income: Boolean, fa: Boolean) = listOf(formatDay(row.day, fa),
    stringResource(walletName(row.wallet)), stringResource(if (income) R.string.income else categoryName(row.category)))
    .joinToString(" · ")

private fun correction(entry: SavedExpense, fa: Boolean) = when {
    fa -> if (entry.income) "اصلاح درآمد" else "اصلاح خرید"
    else -> if (entry.income) "Correct income" else "Correct purchase"
}

/** Corrects a posted purchase or income. The ledger receives a reversal and a replacement, never a changed line. */
@Composable
internal fun MoneyEditor(vm: GuestModel, home: Home, entry: SavedExpense, today: LocalDate, close: () -> Unit) {
    val fa = vm.persian
    val enabled = !vm.busy
    val firstUnit = if (entry.amountIrr % 10 == 0L) UnitOfMoney.TOMAN else UnitOfMoney.RIAL
    val firstAmount = (entry.amountIrr / firstUnit.factor).toString()
    var title by rememberSaveable { mutableStateOf(entry.title) }
    var typed by rememberSaveable { mutableStateOf(firstAmount) }
    var unit by rememberSaveable { mutableStateOf(firstUnit) }
    var wallet by rememberSaveable { mutableStateOf(entry.wallet) }
    var category by rememberSaveable { mutableStateOf(entry.category) }
    var day by rememberSaveable { mutableStateOf(entry.businessDate) }
    val amount = (parseAmount(typed, unit) as? MoneyResult.Valid)?.irr
    val next = entry.amend(title, day, category, wallet, amount)
    val payer = home.policy(if (entry.income) entry.wallet else wallet)
    val check = next?.let { entry.guard(it, payer) } ?: Check.OK
    val versions = listOf(entry.wallet, wallet).associateWith { home.policy(it).version }
    val settled by produceState(false, entry.id) { value = vm.settlesDue(entry) }
    // Deleting is about the saved record. Typed changes wait in the form in case the person comes back.
    var deleting by rememberSaveable { mutableStateOf(false) }
    if (deleting) {
        MoneyRemoval(vm, home, entry, settled, { deleting = false }, close)
        return
    }
    var warning by remember(next, versions) { mutableStateOf(false) }
    EditDialog(
        title = correction(entry, fa), edits = listOf(title, typed, unit, wallet, category, day),
        saved = listOf(entry.title, firstAmount, firstUnit, entry.wallet, entry.category, entry.businessDate),
        fa = fa, problem = formProblem(vm.notice), enabled = enabled, close = close,
        back = if (warning) ({ warning = false }) else null,
        confirm = {
            Button(enabled = enabled && next != null && next != entry.amendment && check != Check.BLOCKED, onClick = {
                if (check != Check.OK && !warning) warning = true
                else vm.correct(entry, requireNotNull(next), versions, warning, close)
            }) { Text(if (warning) stringResource(R.string.confirm) else if (fa) "ثبت اصلاح" else "Save correction") }
        }
    ) {
        if (warning && next != null) {
            Text(next.title, fontWeight = FontWeight.Bold)
            Text(price(next.amountIrr.toBigInteger(), fa), color = Pine, fontSize = 21.sp)
            Text(moneyDetails(next, entry.income, fa), color = Muted)
            Text(stringResource(walletName(payer.wallet)) + " · " + stringResource(
                if (check == Check.NEGATIVE) R.string.negative_correction else R.string.unknown_correction))
            return@EditDialog
        }
        OutlinedTextField(title, { if (withinLimit(it, title, 120)) title = it }, Modifier.fillMaxWidth(), enabled = enabled,
            label = { Text(stringResource(if (entry.income) R.string.income_title else R.string.description)) },
            isError = title.isBlank())
        OutlinedTextField(typed, { if (it.length <= 32) typed = it }, Modifier.fillMaxWidth(), enabled = enabled,
            singleLine = true, label = { Text(stringResource(R.string.amount)) }, isError = amount == null,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr))
        Options(listOf("TOMAN" to R.string.toman, "RIAL" to R.string.rial), unit.name) { unit = UnitOfMoney.valueOf(it) }
        if (amount == null) Text(stringResource(R.string.invalid_amount), color = MaterialTheme.colorScheme.error)
        else Text(price(amount.toBigInteger(), fa), color = Pine, fontSize = 21.sp)
        Options(listOf("wallet" to R.string.cash, "bank" to R.string.bank), wallet) { wallet = it }
        if (!entry.income) Options(listOf("food" to R.string.food, "transport" to R.string.transit, "other" to R.string.misc),
            category) { category = it }
        DateField(day, fa, enabled) { day = it }
        DayShortcuts(day, pastDays(today, fa), fa, enabled) { day = it }
        if (entry.amend(entry.title, day, entry.category, entry.wallet, entry.amountIrr) == null)
            Text(stringResource(if (entry.income) R.string.invalid_income_day else R.string.invalid_expense_day),
                color = MaterialTheme.colorScheme.error)
        if (check == Check.BLOCKED) Text(stringResource(walletName(payer.wallet)) + " · " + stringResource(R.string.blocked_correction),
            color = MaterialTheme.colorScheme.error)
        if (settled) Text(if (fa) "این خرید پرداخت یک سررسید است. سررسید پرداخت‌شده می‌ماند و مبلغ برنامه تغییر نمی‌کند."
            else "This purchase paid a scheduled payment. The payment stays recorded and the plan keeps its amount.")
        Text(stringResource(R.string.correction_note), color = Muted)
        TextButton({ vm.quiet(); deleting = true }, enabled = enabled,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(deletion(entry, fa)) }
    }
}

private fun deletion(entry: SavedExpense, fa: Boolean) = when {
    fa -> if (entry.income) "حذف درآمد" else "حذف خرید"
    else -> if (entry.income) "Delete income" else "Delete purchase"
}

@Composable
private fun MoneyRemoval(vm: GuestModel, home: Home, entry: SavedExpense, settled: Boolean, back: () -> Unit, close: () -> Unit) {
    val fa = vm.persian
    fun t(farsi: String, english: String) = if (fa) farsi else english
    val policy = home.policy(entry.wallet)
    val check = entry.guard(null, policy)
    EditDialog(
        title = if (entry.income) t("این درآمد حذف شود؟", "Delete this income?") else t("این خرید حذف شود؟", "Delete this purchase?"),
        edits = entry, saved = entry, fa = fa, problem = formProblem(vm.notice), enabled = !vm.busy, close = close, back = back,
        confirm = {
            Button({ vm.delete(entry, mapOf(entry.wallet to policy.version), check != Check.OK, close) }, enabled = !vm.busy && check != Check.BLOCKED,
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) { Text(deletion(entry, fa)) }
        }
    ) {
        Text(entry.title, fontWeight = FontWeight.Bold)
        Text(price(entry.amountIrr.toBigInteger(), fa), color = Pine, fontSize = 21.sp)
        Text(moneyDetails(entry.amendment, entry.income, fa), color = Muted)
        Text(t("از فهرست و گزارش‌ها برداشته می‌شود و سابقهٔ آن در دفتر می‌ماند.",
            "It leaves your lists and reports. Its history stays in the ledger."))
        if (settled) Text(t("سررسید آن دوباره باز می‌شود.", "Its scheduled payment opens again."))
        val account = stringResource(walletName(entry.wallet)) + " · "
        when (check) {
            Check.OK -> Unit
            Check.UNKNOWN -> Text(account + t("ماندهٔ اولیه وارد نشده است و مانده همچنان نامشخص می‌ماند.",
                "The opening balance is missing, so the balance stays unknown."))
            Check.NEGATIVE -> Text(account + t("با حذف این درآمد ماندهٔ حساب منفی می‌شود.",
                "Without this income the balance falls below zero."), color = MaterialTheme.colorScheme.error)
            Check.BLOCKED -> Text(account + t("تنظیم این حساب اجازهٔ حذف این درآمد را نمی‌دهد.",
                "The rule of this account does not allow deleting this income."), color = MaterialTheme.colorScheme.error)
        }
    }
}
