package hamrah.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import hamrah.bank.BANK_PURCHASE_ACCOUNT
import hamrah.bank.debitAmount
import hamrah.bank.equalDebitMatches
import hamrah.composition.GuestModel
import hamrah.storage.Home

private fun readDebit(context: Context): Long? = runCatching {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = clipboard.primaryClip ?: return null
    if (clip.itemCount != 1) return null
    val text = clip.getItemAt(0).text ?: return null
    if (text.length > 1024) return null
    debitAmount(text.toString())
}.getOrNull()

@Composable
internal fun BankMessage(vm: GuestModel, home: Home, day: String, fa: Boolean) {
    fun t(a: String, b: String) = if (fa) a else b
    val context = LocalContext.current
    var open by remember(home, day) { mutableStateOf(false) }
    var amount by remember(home, day) { mutableStateOf<Long?>(null) }
    var failed by remember(home, day) { mutableStateOf(false) }
    fun close() { open = false; amount = null; failed = false }
    if (!open) {
        TextButton(onClick = { open = true }, enabled = !vm.busy) {
            Text(t("بررسی پیامک بانکی", "Review bank SMS"))
        }
        return
    }
    Block {
        val value = amount
        if (value == null) {
            if (SmsPanel(vm, home, day, fa)) {
                TextButton(onClick = { close() }) { Text(t("بستن بررسی", "Close review")) }
                return@Block
            }
            Text(t("پیام برداشت را کپی کنید. فقط با زدن دکمه، متن کپی‌شده روی دستگاه بررسی می‌شود. همراه متن را ذخیره نمی‌کند. پس از بررسی، کلیپ‌بورد را پاک کنید.",
                "Copy one debit message. Tapping below checks the clipboard locally. Hamrah does not save the message. Clear your clipboard afterwards."))
            Button(onClick = {
                amount = readDebit(context)
                failed = amount == null
            }, enabled = !vm.busy) { Text(t("چسباندن و بررسی", "Paste and check")) }
            if (failed) Text(t("برداشت مشخصی پیدا نشد. هزینه را دستی وارد کنید.",
                "No clear debit found. Enter the expense manually."))
        } else {
            DebitReview(value, day, home, fa, !vm.busy, dismiss = { close() }) {
                close()
                vm.proposeDebit(value, home, day)
            }
        }
        TextButton(onClick = { close() }) { Text(t("انصراف", "Cancel")) }
    }
}

@Composable
internal fun DebitReview(
    amount: Long,
    day: String,
    home: Home,
    fa: Boolean,
    enabled: Boolean,
    dismiss: () -> Unit,
    accept: () -> Unit,
) {
    fun t(a: String, b: String) = if (fa) a else b
    val account = stringResource(walletName(BANK_PURCHASE_ACCOUNT))
    Text(t("حساب هزینه: $account", "Expense account: $account"))
    Text(t("مبلغ: ", "Amount: ") + price(amount.toBigInteger(), fa))
    Text(t("تاریخ خرید به وقت تهران: ", "Purchase date in Tehran: ") + formatDay(day, fa))
    Text(t("این پیشنهاد فقط برای خرید واقعی از حساب بالاست. مدرک پرداخت نیست.",
        "Review this only for a real purchase from the account shown. This is not proof of payment."))
    val matches = equalDebitMatches(home, amount)
    var distinct by remember(amount, day, home) { mutableStateOf(false) }
    if (matches.found) {
        Text(t("ثبت‌های هم‌مبلغ: ${matches.purchases} هزینه و ${matches.drafts} پیش‌نویس. حساب و تاریخ را مقایسه کنید.",
            "Equal amounts: ${matches.purchases} purchases and ${matches.drafts} drafts. Compare account and date."))
        TextButton(onClick = dismiss, enabled = enabled) { Text(t("همان خرید است", "Same purchase")) }
        FilterChip(selected = distinct, onClick = { distinct = !distinct }, enabled = enabled,
            label = { Text(t("تأیید می‌کنم خرید جداگانه است", "I confirm this is a separate purchase")) })
    }
    Button(onClick = accept, enabled = enabled && (!matches.found || distinct)) {
        Text(t("ساخت پیش‌نویس هزینه", "Draft an expense"))
    }
    TextButton(onClick = dismiss, enabled = enabled) {
        Text(t("حساب اشتباه است · رد پیشنهاد", "Wrong account · dismiss suggestion"))
    }
}
