package hamrah.ui

import androidx.core.content.edit

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import hamrah.ui.account.Select

private fun clean(value: String) = value.filter {
    it.isLetterOrDigit() || it == ' ' || it == '-' || it == '\u200c'
}.take(24)

internal fun safeName(value: String) = clean(value).trim()

internal fun assistantGuide(fa: Boolean, brief: Boolean, cloud: Boolean, count: Int, pending: Int): String {
    fun t(p: String, e: String) = if (fa) p else e
    val summary = if (cloud) t("آماده $count · نیاز به تکمیل $pending", "Ready $count · Needs details $pending")
        else t("باقی‌ماندهٔ امروز $count · عقب‌افتاده $pending", "Open today $count · Overdue $pending")
    val hint = if (cloud) t("ابتدا قسمت‌های مبهم را تکمیل کن. هر پیشنهاد را جداگانه هم می‌توان تأیید کرد.",
        "Resolve missing details first. You can approve each suggestion separately.")
        else t("کار و هزینه را با هم بنویس. واحد مبلغ را هم مشخص کن.",
            "Enter a task and expense together. Include the amount unit.")
    return if (brief) summary else "$summary\n$hint"
}

@Composable
internal fun AssistantStyle(fa: Boolean, remaining: Int, overdue: Int, scope: String = "guest") {
    fun t(p: String, e: String) = if (fa) p else e
    val prefs = LocalContext.current.getSharedPreferences("assistant-style", 0)
    val cloud = scope != "guest"
    var edit by remember(scope) { mutableStateOf(false) }
    var name by remember(scope) { mutableStateOf(prefs.getString("$scope/name", "").orEmpty()) }
    var tone by remember(scope) { mutableStateOf(prefs.getString("$scope/tone", "normal").orEmpty()) }
    var brief by remember(scope) { mutableStateOf(prefs.getBoolean("$scope/brief", false)) }
    var emoji by remember(scope) { mutableStateOf(prefs.getBoolean("$scope/emoji", false)) }
    val prompt = when (tone) {
        "formal" -> t("لطفاً برنامهٔ خود را وارد کنید", "Please enter your plan")
        "warm" -> t("بیا با هم برنامه بچینیم!", "Let’s plan together!")
        else -> t("امروز چه خبر؟", "What’s happening today?")
    }
    val title = safeName(name).ifEmpty { t("همراه", "Hamrah") }
    Text("$title · $prompt" + if (emoji) " ✨" else "", style = MaterialTheme.typography.titleMedium)
    Text(assistantGuide(fa, brief, cloud, remaining, overdue), style = MaterialTheme.typography.bodyMedium)
    TextButton(onClick = { edit = !edit }) { Text(t("شخصیت دستیار", "Assistant style")) }
    if (edit) {
        Text(t("تنها برای این فضا در این دستگاه", "Only for this space on this device"))
        OutlinedTextField(name, { raw ->
            name = clean(raw)
            prefs.edit { putString("$scope/name", safeName(name)) }
        }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(t("نام دستیار", "Assistant name")) })
        Select(listOf("normal" to t("معمولی", "Neutral"), "warm" to t("صمیمی", "Friendly"),
            "formal" to t("رسمی", "Formal")), tone) {
            tone = it
            prefs.edit { putString("$scope/tone", tone) }
        }
        FilterChip(brief, {
            brief = !brief
            prefs.edit { putBoolean("$scope/brief", brief) }
        }, { Text(t("پاسخ کوتاه", "Brief replies")) })
        FilterChip(emoji, {
            emoji = !emoji
            prefs.edit { putBoolean("$scope/emoji", emoji) }
        }, { Text(t("شکلک", "Emoji")) })
        TextButton(onClick = {
            prefs.edit { remove("$scope/name").remove("$scope/tone")
                .remove("$scope/brief").remove("$scope/emoji") }
            name = ""
            tone = "normal"
            brief = false
            emoji = false
        }) { Text(t("بازنشانی شخصیت", "Reset style")) }
    }
}
