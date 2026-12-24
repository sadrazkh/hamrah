package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import hamrah.R
import hamrah.composition.GuestModel
import hamrah.finance.*
import hamrah.planning.parseDay
import hamrah.storage.*
import java.time.LocalDate

private fun DueKind.label(fa: Boolean) = when (this) {
    DueKind.CHECK -> if (fa) "چک" else "Check"
    DueKind.RENT -> if (fa) "اجاره" else "Rent"
    DueKind.INSTALLMENT -> if (fa) "قسط" else "Installment"
}

private val persianMonthsFa = listOf("فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند")
private val persianMonthsEn = listOf("Farvardin", "Ordibehesht", "Khordad", "Tir", "Mordad", "Shahrivar",
    "Mehr", "Aban", "Azar", "Dey", "Bahman", "Esfand")

/** Shows a due date in the plan's own calendar. Gregorian stays in the ISO form used by the date field. */
internal fun dueLabel(iso: String, persian: Boolean, fa: Boolean): String {
    if (!persian) return iso
    val date = PersianMonths.date(LocalDate.parse(iso))
    fun digits(n: Int) = if (fa) n.toString().map { '۰' + (it - '0') }.joinToString("") else n.toString()
    return "${digits(date.day)} ${(if (fa) persianMonthsFa else persianMonthsEn)[date.month - 1]} ${digits(date.year)}"
}

/** One year in full, then the last date of a longer plan. */
internal fun dueDates(days: List<String>, persian: Boolean, fa: Boolean): String {
    val shown = if (days.size > 13) days.take(12) else days
    return shown.joinToString(" · ") { dueLabel(it, persian, fa) } +
        if (days.size > 13) " … " + dueLabel(days.last(), persian, fa) else ""
}

internal fun LazyListScope.dues(vm: GuestModel, home: Home, today: String, onToday: Boolean) {
    val slots = if (onToday) home.dues.filter { it.paymentId == null && it.day <= today } else home.dues
    if (!onToday) item("new-due") { DueCreator(vm, today) }
    items(slots, key = { it.id }) { slot ->
        val fa = vm.persian
        fun t(p: String, e: String) = if (fa) p else e
        var action by remember { mutableStateOf("") }
        val paid = slot.paymentId != null
        val status = when {
            paid -> t("ثبت شده", "Recorded")
            slot.day < today -> t("عقب‌افتاده", "Overdue")
            slot.day == today -> t("امروز", "Due today")
            else -> t("آینده", "Upcoming")
        }
        Block(if (!paid && slot.day <= today) Amber else Mint) {
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(slot.kind.label(fa) + " · " + slot.title + " · " + status)
                Text(shownDay(slot.day, fa) + " · " + formatDay(slot.day, fa) + " · " + slot.number + "/" + slot.total)
                Text(price(slot.amountIrr.toBigInteger(), fa), color = Pine)
            }
            // The day tells the slots of one plan apart.
            val item = slot.title + " · " + formatDay(slot.day, fa)
            @Composable fun Action(name: String, kind: String) = TextButton(onClick = { action = kind }, enabled = !vm.busy,
                modifier = Modifier.names(name, item)) { Text(name) }
            if (!paid) Row {
                val review = t("بررسی پرداخت", "Review payment")
                Button(onClick = { action = "pay" }, enabled = !vm.busy, modifier = Modifier.names(review, item)) { Text(review) }
                Action(t("حذف نوبت", "Remove slot"), "cancel")
            }
            if (!paid && slot.total > 1) Action(t("لغو همهٔ نوبت‌های پرداخت‌نشده", "Cancel all unpaid slots"), "all")
        }
        if (action.isNotEmpty()) {
            val remove = action != "pay"
            var wallet by remember { mutableStateOf("bank") }
            val policy = home.policy(wallet)
            val guard = policy.guard(slot.amountIrr)
            val warn = guard == Check.UNKNOWN || guard == Check.NEGATIVE
            var approved by remember(policy, today) { mutableStateOf(false) }
            var paidOn by remember { mutableStateOf(today) }
            // The person may record a payment later than it happened, but never one that has not happened.
            val paidDay = parseDay(paidOn)?.toString()?.takeIf { it <= today }
            AlertDialog(
                onDismissRequest = { action = "" },
                title = { Text(if (action == "all") t("همهٔ نوبت‌های پرداخت‌نشدهٔ این برنامه حذف شوند؟", "Remove all unpaid slots in this plan?")
                    else if (remove) t("فقط همین نوبت حذف شود؟", "Remove only this slot?")
                    else t("ثبت پرداخت واقعی", "Record actual payment")) },
                text = {
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        Text(slot.title + " · " + shownDay(slot.day, fa))
                        Text(price(slot.amountIrr.toBigInteger(), fa))
                        if (!remove) {
                            DateField(paidOn, fa, !vm.busy, t("تاریخ پرداخت", "Payment date")) { paidOn = it }
                            DayShortcuts(paidOn, pastDays(LocalDate.parse(today), fa), fa, !vm.busy) { paidOn = it }
                            if (paidDay == null) Text(stringResource(R.string.invalid_expense_day), color = MaterialTheme.colorScheme.error)
                            Text(stringResource(R.string.misc))
                            Options(listOf("wallet" to R.string.cash, "bank" to R.string.bank), wallet) { wallet = it }
                            if (guard == Check.BLOCKED) Text(stringResource(R.string.blocked_title))
                            if (warn) {
                                Text(stringResource(if (guard == Check.UNKNOWN) R.string.warning_body else R.string.negative_message))
                                CheckRow(approved, t("هشدار را خواندم", "I understand")) { approved = it }
                            }
                        }
                    }
                },
                confirmButton = {
                    Button(enabled = !vm.busy && (remove || (paidDay != null && guard != Check.BLOCKED && (!warn || approved))),
                        onClick = {
                            if (remove) vm.cancelDue(slot, action == "all") else vm.settle(slot, requireNotNull(paidDay), policy, approved)
                            action = ""
                        }) { Text(if (remove) t("حذف", "Remove") else t("پرداخت کردم", "I paid")) }
                },
                dismissButton = { TextButton(onClick = { action = "" }) { Text(stringResource(R.string.cancel)) } }
            )
        }
    }
}

@Composable
private fun DueCreator(vm: GuestModel, today: String) {
    val fa = vm.persian
    fun t(p: String, e: String) = if (fa) p else e
    var expanded by remember { mutableStateOf(false) }
    OutlinedButton(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth()) {
        Text(t("افزودن قسط، چک یا اجاره", "Add installments, check or rent"))
    }
    if (!expanded) return
    var kind by remember { mutableStateOf(DueKind.INSTALLMENT) }
    var title by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var count by remember { mutableStateOf("1") }
    var date by remember { mutableStateOf(today) }
    var skip by remember { mutableStateOf(false) }
    var calendar by remember { mutableStateOf<Boolean?>(null) }
    val persian = calendar ?: fa
    val monthly = kind != DueKind.CHECK
    val plan = DuePlan(title, kind, (parseAmount(amount, UnitOfMoney.TOMAN) as? MoneyResult.Valid)?.irr ?: 0,
        date, if (monthly) asciiDigits(count).toIntOrNull() ?: 0 else 1, monthly && skip, persian)
    val days = remember(plan) { plan.days() }
    Block {
        Text(t("محلی، با پشتیبان و بدون همگام‌سازی", "Local schedules are included in backups and excluded from sync"))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            DueKind.entries.forEach { option ->
                FilterChip(kind == option, { kind = option }, label = { Text(option.label(fa)) })
            }
        }
        OutlinedTextField(title, { if (it.length <= 100) title = it }, singleLine = true,
            label = { Text(t("عنوان", "Title")) })
        OutlinedTextField(amount, { if (it.length <= 28) amount = it }, singleLine = true,
            label = { Text(t("مبلغ هر نوبت به تومان", "Toman per payment")) })
        DateField(date, fa, name = t("اولین سررسید", "First due date")) { date = it }
        if (monthly) {
            OutlinedTextField(count, { if (it.length <= 3) count = it }, singleLine = true,
                label = { Text(t("تعداد پرداخت ماهانه (۱ تا ۱۲۰)", "Monthly payments (1–120)")) })
            Text(t("تقویم تکرار", "Recurrence calendar"))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FilterChip(persian, { calendar = true }, label = { Text(t("شمسی", "Persian")) })
                FilterChip(!persian, { calendar = false }, label = { Text(t("میلادی", "Gregorian")) })
            }
            Text(t("اگر روز انتخابی در ماه نبود", "If the month lacks this day"))
            FilterChip(!skip, { skip = false }, label = { Text(t("آخرین روز ماه", "Last day")) })
            FilterChip(skip, { skip = true }, label = { Text(t("رد کردن ماه", "Skip month")) })
        }
        if (days.isNotEmpty()) {
            Text(dueDates(days, persian, fa))
            Text(t("جمع برنامه", "Scheduled total") + " · " + price(plan.amountIrr.toBigInteger() * days.size.toBigInteger(), fa))
        } else Text(t("عنوان، مبلغ مثبت، تاریخ و تعداد را بررسی کنید.", "Check title, positive amount, date and count."))
        Button(enabled = !vm.busy && days.isNotEmpty(), onClick = { vm.schedule(plan); expanded = false }) {
            Text(t("ذخیره بدون ثبت هزینه", "Save without posting"))
        }
    }
}
