package hamrah.ui

import android.content.SharedPreferences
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

internal data class AssistantPresentation(
    val tone: String = "normal",
    val brief: Boolean = false,
    val language: String = "app",
    val hideTools: Boolean = false,
    val hideOverview: Boolean = false,
) {
    fun persian(appFa: Boolean) = when (language) {
        "fa" -> true
        "en" -> false
        else -> appFa
    }
}

internal fun SharedPreferences.presentation(scope: String) = AssistantPresentation(
    getString("$scope/tone", null).orEmpty().takeIf { it == "warm" || it == "formal" } ?: "normal",
    getBoolean("$scope/brief", false),
    getString("$scope/language", null).orEmpty().takeIf { it == "fa" || it == "en" } ?: "app",
    getBoolean("$scope/hideTools", false),
    getBoolean("$scope/hideOverview", false),
)

internal fun SharedPreferences.resetAssistantStyle(scope: String) {
    edit {
        remove("$scope/name").remove("$scope/tone").remove("$scope/brief").remove("$scope/emoji")
            .remove("$scope/language").remove("$scope/hideTools").remove("$scope/hideOverview")
    }
}

@Composable
internal fun assistantPresentation(scope: String = "guest"): AssistantPresentation {
    val prefs = LocalContext.current.getSharedPreferences("assistant-style", 0)
    var presentation by remember(prefs, scope) { mutableStateOf(prefs.presentation(scope)) }
    DisposableEffect(prefs, scope) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == null || key.startsWith("$scope/")) presentation = prefs.presentation(scope)
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        presentation = prefs.presentation(scope)
        onDispose { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    return presentation
}

internal enum class AssistantReply { CLARIFY, TASK, EXPENSE, INCOME, BOTH, REVIEW }

internal fun assistantReply(presentation: AssistantPresentation, appFa: Boolean, reply: AssistantReply): String {
    fun t(fa: String, en: String) = if (presentation.persian(appFa)) fa else en
    val text = when (reply) {
        AssistantReply.CLARIFY -> t("جزئیات مشخص‌نشده را تکمیل کن.", "Complete the missing details.")
        AssistantReply.TASK -> t("کار ثبت شد", "Task saved")
        AssistantReply.EXPENSE -> t("خرید ثبت شد", "Purchase saved")
        AssistantReply.INCOME -> t("درآمد ثبت شد", "Income saved")
        AssistantReply.BOTH -> t("هر دو مورد ثبت شدند", "Both items saved")
        AssistantReply.REVIEW -> t("پیشنهادها آمادهٔ بررسی‌اند.", "Suggestions are ready for review.")
    }
    if (presentation.brief || reply == AssistantReply.CLARIFY) return text
    return when (presentation.tone) {
        "warm" -> t("انجام شد. ", "Done. ") + text
        "formal" -> t("به‌روزرسانی همراه. ", "Hamrah update. ") + text
        else -> text
    }
}

private fun persian(count: Int) = count.toString().map { '۰' + (it - '0') }.joinToString("")

internal fun assistantGuide(fa: Boolean, brief: Boolean, cloud: Boolean, count: Int, pending: Int): String {
    fun t(p: String, e: String) = if (fa) p else e
    val summary = if (cloud) t("آماده ${persian(count)} · نیاز به تکمیل ${persian(pending)}", "Ready $count · Needs details $pending")
        else t("باقی‌ماندهٔ امروز ${persian(count)} · عقب‌افتاده ${persian(pending)}", "Open today $count · Overdue $pending")
    val hint = if (cloud) t("ابتدا قسمت‌های مبهم را تکمیل کن. هر پیشنهاد را جداگانه هم می‌توان تأیید کرد.",
        "Resolve missing details first. You can approve each suggestion separately.")
        else t("کار و هزینه را با هم بنویس. واحد مبلغ را هم مشخص کن.",
            "Enter a task and expense together. Include the amount unit.")
    return if (brief) summary else "$summary\n$hint"
}

@Composable
internal fun AssistantStyle(fa: Boolean, remaining: Int, overdue: Int, presentation: AssistantPresentation,
                            scope: String = "guest") {
    fun t(p: String, e: String) = if (fa) p else e
    val prefs = LocalContext.current.getSharedPreferences("assistant-style", 0)
    val cloud = scope != "guest"
    var edit by remember(scope) { mutableStateOf(false) }
    var name by remember(scope) { mutableStateOf(prefs.getString("$scope/name", "").orEmpty()) }
    var emoji by remember(scope) { mutableStateOf(prefs.getBoolean("$scope/emoji", false)) }
    fun reply(p: String, e: String) = if (presentation.persian(fa)) p else e
    val prompt = when (presentation.tone) {
        "formal" -> reply("لطفاً برنامهٔ خود را وارد کنید", "Please enter your plan")
        "warm" -> reply("بیا با هم برنامه بچینیم!", "Let’s plan together!")
        else -> reply("امروز چه خبر؟", "What’s happening today?")
    }
    val title = safeName(name).ifEmpty { reply("همراه", "Hamrah") }
    Text("$title · $prompt" + if (emoji) " ✨" else "", style = MaterialTheme.typography.titleMedium)
    if (!presentation.hideOverview)
        Text(assistantGuide(presentation.persian(fa), presentation.brief, cloud, remaining, overdue),
            style = MaterialTheme.typography.bodyMedium)
    TextButton(onClick = { edit = !edit }) { Text(t("شخصیت دستیار", "Assistant style")) }
    if (edit) {
        Text(t("تنها برای این فضا در این دستگاه", "Only for this space on this device"))
        OutlinedTextField(name, { raw ->
            name = clean(raw)
            prefs.edit { putString("$scope/name", safeName(name)) }
        }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(t("نام دستیار", "Assistant name")) })
        Select(listOf("normal" to t("معمولی", "Neutral"), "warm" to t("صمیمی", "Friendly"),
            "formal" to t("رسمی", "Formal")), presentation.tone) {
            prefs.edit { putString("$scope/tone", it) }
        }
        FilterChip(presentation.brief, {
            prefs.edit { putBoolean("$scope/brief", !presentation.brief) }
        }, { Text(t("پاسخ کوتاه", "Brief replies")) })
        FilterChip(emoji, {
            emoji = !emoji
            prefs.edit { putBoolean("$scope/emoji", emoji) }
        }, { Text(t("شکلک", "Emoji")) })
        Text(t("زبان پاسخ دستیار", "Assistant reply language"))
        Select(listOf("app" to t("همان زبان برنامه", "Match app language"), "fa" to "فارسی", "en" to "English"),
            presentation.language) { prefs.edit { putString("$scope/language", it) } }
        FilterChip(presentation.hideTools, {
            prefs.edit { putBoolean("$scope/hideTools", !presentation.hideTools) }
        }, { Text(t("پنهان کردن ابزارهای ورودی اختیاری", "Hide optional input tools")) })
        FilterChip(presentation.hideOverview, {
            prefs.edit { putBoolean("$scope/hideOverview", !presentation.hideOverview) }
        }, { Text(t("پنهان کردن خلاصهٔ دستیار", "Hide assistant summary")) })
        TextButton(onClick = {
            prefs.resetAssistantStyle(scope)
            name = ""
            emoji = false
        }) { Text(t("بازنشانی شخصیت", "Reset style")) }
    }
}
