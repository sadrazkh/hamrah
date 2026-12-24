package hamrah.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.DateField

@Composable
internal fun ExtendSeriesButton(vm: AccountModel, row: CloudTask, fa: Boolean, enabled: Boolean) {
    val rule = row.series ?: return
    fun t(p: String, e: String) = if (fa) p else e
    var editing by remember(row) { mutableStateOf(false) }
    val online = enabled && !vm.deferWrites
    TextButton(onClick = { editing = true }, enabled = online) {
        Text(t("تمدید تکرار تا پس از ", "Extend series beyond ") + rule.endsOn)
    }
    if (!editing) return
    var input by remember { mutableStateOf("") }
    var review by remember { mutableStateOf(false) }
    val through = rule.extension(input)
    AlertDialog(
        onDismissRequest = { editing = false },
        title = { Text(t("تمدید تکرار", "Extend series")) },
        text = {
            Column {
                Text(row.title)
                Text(t("پایان فعلی", "Current end") + " · " + rule.endsOn)
                if (review) {
                    Text(t("پایان جدید، شامل این روز", "New end, inclusive") + " · " + through)
                    Text(t("نوبت‌های موجود تغییر نمی‌کنند.", "Existing occurrences stay unchanged."))
                } else {
                    DateField(input, fa, name = t("پایان جدید", "New end date")) { input = it }
                    Text(t("تاریخی پس از پایان فعلی انتخاب کن. حداکثر ۳۶۶ نوبت جدید.",
                        "Enter a later date. Add up to 366 new occurrences."))
                }
            }
        },
        confirmButton = {
            Button(enabled = online && through != null, onClick = {
                if (!review) review = true
                else {
                    editing = false
                    vm.run { extendSeries(row, requireNotNull(through)) }
                }
            }) { Text(if (review) t("تأیید تمدید", "Confirm extension") else t("بررسی", "Review")) }
        },
        dismissButton = {
            TextButton(onClick = { if (review) review = false else editing = false }) {
                Text(if (review) t("بازگشت", "Back") else t("انصراف", "Cancel"))
            }
        }
    )
}
