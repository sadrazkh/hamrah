package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import hamrah.R
import hamrah.composition.GuestModel
import hamrah.finance.*
import hamrah.storage.*

private fun DueKind.label(fa: Boolean) = when (this) {
    DueKind.CHECK -> if (fa) "چک" else "Check"
    DueKind.RENT -> if (fa) "اجاره" else "Rent"
    DueKind.INSTALLMENT -> if (fa) "قسط" else "Installment"
}

internal fun LazyListScope.dues(vm: GuestModel, home: Home, today: String, onToday: Boolean) {
    val slots = if (onToday) home.dues.filter { it.paymentId == null && it.day <= today } else home.dues
    if (!onToday) item { DueCreator(vm, today) }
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
            Text(slot.kind.label(fa) + " · " + slot.title + " · " + status)
            Text(slot.day + " · " + formatDay(slot.day, fa) + " · " + slot.number + "/" + slot.total)
            Text(price(slot.amountIrr.toBigInteger(), fa), color = Pine)
            if (!paid) Row {
                Button(onClick = { action = "pay" }, enabled = !vm.busy) { Text(t("بررسی پرداخت", "Review payment")) }
                TextButton(onClick = { action = "cancel" }, enabled = !vm.busy) { Text(t("حذف نوبت", "Remove slot")) }
            }
            if (!paid && slot.total > 1) TextButton(onClick = { action = "all" }, enabled = !vm.busy) {
                Text(t("لغو همهٔ نوبت‌های پرداخت‌نشده", "Cancel all unpaid slots"))
            }
        }
        if (action.isNotEmpty()) {
            val remove = action != "pay"
            var wallet by remember { mutableStateOf("bank") }
            val policy = home.policy(wallet)
            val guard = policy.guard(slot.amountIrr)
            val warn = guard == Check.UNKNOWN || guard == Check.NEGATIVE
            var approved by remember(policy, today) { mutableStateOf(false) }
            AlertDialog(
                onDismissRequest = { action = "" },
                title = { Text(if (action == "all") t("همهٔ نوبت‌های پرداخت‌نشدهٔ این برنامه حذف شوند؟", "Remove all unpaid slots in this plan?")
                    else if (remove) t("فقط همین نوبت حذف شود؟", "Remove only this slot?")
                    else t("ثبت پرداخت واقعی", "Record actual payment")) },
                text = {
                    Column {
                        Text(slot.title + " · " + slot.day)
                        Text(price(slot.amountIrr.toBigInteger(), fa))
                        if (!remove) {
                            Text(t("تاریخ پرداخت", "Payment date") + " · " + today)
                            Text(stringResource(R.string.misc))
                            Options(listOf("wallet" to R.string.cash, "bank" to R.string.bank), wallet) { wallet = it }
                            if (guard == Check.BLOCKED) Text(stringResource(R.string.blocked_title))
                            if (warn) {
                                Text(stringResource(if (guard == Check.UNKNOWN) R.string.warning_body else R.string.negative_message))
                                Row {
                                    Checkbox(checked = approved, onCheckedChange = { approved = it })
                                    Text(t("هشدار را خواندم", "I understand"))
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    Button(enabled = !vm.busy && (remove || (guard != Check.BLOCKED && (!warn || approved))),
                        onClick = {
                            if (remove) vm.cancelDue(slot, action == "all") else vm.settle(slot, today, policy, approved)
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
    val monthly = kind != DueKind.CHECK
    val plan = DuePlan(title, kind, (parseAmount(amount, UnitOfMoney.TOMAN) as? MoneyResult.Valid)?.irr ?: 0,
        asciiDigits(date.trim()), if (monthly) asciiDigits(count).toIntOrNull() ?: 0 else 1, monthly && skip)
    val days = remember(plan) { plan.days() }
    Block {
        Text(t("محلی، بدون همگام‌سازی یا پشتیبان برنامهٔ پرداخت", "Local schedules only, excluded from backup and sync"))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            DueKind.entries.forEach { option ->
                FilterChip(kind == option, { kind = option }, label = { Text(option.label(fa)) })
            }
        }
        OutlinedTextField(title, { if (it.length <= 100) title = it }, singleLine = true,
            label = { Text(t("عنوان", "Title")) })
        OutlinedTextField(amount, { if (it.length <= 28) amount = it }, singleLine = true,
            label = { Text(t("مبلغ هر نوبت به تومان", "Toman per payment")) })
        OutlinedTextField(date, { if (it.length <= 10) date = it }, singleLine = true,
            label = { Text(t("اولین سررسید میلادی", "First due date") + " YYYY-MM-DD") })
        if (monthly) {
            OutlinedTextField(count, { if (it.length <= 3) count = it }, singleLine = true,
                label = { Text(t("تعداد پرداخت ماهانه (۱ تا ۱۲۰)", "Monthly payments (1–120)")) })
            Text(t("اگر روز انتخابی در ماه نبود", "If the month lacks this day"))
            FilterChip(!skip, { skip = false }, label = { Text(t("آخرین روز ماه", "Last day")) })
            FilterChip(skip, { skip = true }, label = { Text(t("رد کردن ماه", "Skip month")) })
        }
        if (days.isNotEmpty()) {
            Text(days.take(3).joinToString(" · ") + if (days.size > 3) " … " + days.last() else "")
            Text(t("جمع برنامه", "Scheduled total") + " · " + price(plan.amountIrr.toBigInteger() * days.size.toBigInteger(), fa))
        } else Text(t("عنوان، مبلغ مثبت، تاریخ و تعداد را بررسی کنید.", "Check title, positive amount, date and count."))
        Button(enabled = !vm.busy && days.isNotEmpty(), onClick = { vm.schedule(plan); expanded = false }) {
            Text(t("ذخیره بدون ثبت هزینه", "Save without posting"))
        }
    }
}
