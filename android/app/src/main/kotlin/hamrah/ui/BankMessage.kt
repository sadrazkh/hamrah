package hamrah.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import hamrah.bank.debitAmount
import hamrah.bank.possibleDuplicate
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
            SmsPanel(fa, day, !vm.busy) { amount = it }
            Text(t("پیام برداشت را کپی کنید. فقط با زدن دکمه، متن کپی‌شده روی دستگاه بررسی می‌شود. همراه متن را ذخیره نمی‌کند. پس از بررسی، کلیپ‌بورد را پاک کنید.",
                "Copy one debit message. Tapping below checks the clipboard locally. Hamrah does not save the message. Clear your clipboard afterwards."))
            Button(onClick = {
                amount = readDebit(context)
                failed = amount == null
            }, enabled = !vm.busy) { Text(t("چسباندن و بررسی", "Paste and check")) }
            if (failed) Text(t("برداشت مشخصی پیدا نشد. هزینه را دستی وارد کنید.",
                "No clear debit found. Enter the expense manually."))
        } else {
            Text(price(value.toBigInteger(), fa))
            Text(t("فقط برای خرید واقعی امروز، $day به وقت تهران. انتقال یا دریافت وجه را هزینه ثبت نکنید.",
                "Only for a real purchase today, $day in Tehran. Exclude transfers and incoming payments."))
            val duplicate = possibleDuplicate(home, value)
            if (duplicate) {
                Text(t("هزینه یا پیش‌نویس هم‌مبلغ پیدا شد. ممکن است تکراری باشد.",
                    "A purchase or draft has the same amount. It might be a duplicate."))
                TextButton(onClick = { close() }) { Text(t("همان خرید است", "Same purchase")) }
            }
            Button(onClick = { close(); vm.proposeDebit(value, home, day) }, enabled = !vm.busy) {
                Text(if (duplicate) t("پیش‌نویس خرید جداگانه", "Draft a separate purchase")
                    else t("ساخت پیش‌نویس هزینه", "Draft an expense"))
            }
        }
        TextButton(onClick = { close() }) { Text(t("انصراف", "Cancel")) }
    }
}
