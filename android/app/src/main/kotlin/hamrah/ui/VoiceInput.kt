package hamrah.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay

internal fun dictationRequest(fa: Boolean) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (fa) "fa-IR" else "en-US")
    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)

internal fun withTranscript(existing: String, raw: String): String? {
    val words = raw.trim()
    if (words.isEmpty() || '\u0000' in raw) return null
    val gap = if (existing.isEmpty() || existing.last().isWhitespace()) "" else " "
    return (existing + gap + words).takeIf { it.length <= 2000 }
}

@Composable
internal fun VoiceInput(fa: Boolean, existing: String, enabled: Boolean, insert: (String) -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    var open by remember(fa, enabled) { mutableStateOf(false) }
    val label = t("گفتار به متن", "Voice input")
    TextButton(onClick = { open = true }, enabled = enabled) { Text(label) }
    if (!open) return

    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val available = remember(context) {
        Build.VERSION.SDK_INT >= 31 && runCatching {
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        }.getOrDefault(false)
    }
    val failed = t("گفتار تشخیص داده نشد. بستهٔ زبان آفلاین را بررسی کنید یا تایپ کنید.",
        "Speech unavailable. Check your offline language pack or type instead.")
    val denied = t("دسترسی میکروفون داده نشد. می‌توانید تایپ کنید.",
        "Microphone permission denied. You can still type.")
    val microphone = Manifest.permission.RECORD_AUDIO
    var active by remember { mutableStateOf<SpeechRecognizer?>(null) }
    var transcript by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf("") }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        status = if (allowed) t("برای شروع، ضبط را بزنید.", "Tap Record to start.") else denied
    }
    fun stop() {
        val session = active ?: return
        active = null
        runCatching { session.cancel() }
        runCatching { session.destroy() }
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) {
                stop()
                transcript = null
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); stop() }
    }
    LaunchedEffect(active) {
        val session = active ?: return@LaunchedEffect
        delay(30000)
        if (session === active) { stop(); status = failed }
    }
    fun record() {
        if (active != null || Build.VERSION.SDK_INT < 31 ||
            !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        if (context.checkSelfPermission(microphone) != PackageManager.PERMISSION_GRANTED) {
            permission.launch(microphone)
            return
        }
        status = ""
        try {
            val session = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            active = session
            session.setRecognitionListener(object : RecognitionListener {
                override fun onResults(results: Bundle?) {
                    if (session !== active) return
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    stop()
                    if (text.isNullOrBlank()) status = failed else transcript = text
                }
                override fun onError(error: Int) {
                    if (session !== active) return
                    stop()
                    status = if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) denied else failed
                }
                override fun onReadyForSpeech(params: Bundle?) = Unit
                override fun onBeginningOfSpeech() = Unit
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() = Unit
                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
            session.startListening(dictationRequest(fa))
        } catch (_: RuntimeException) { stop(); status = failed }
    }
    val combined = transcript?.let { withTranscript(existing, it) }
    val close = { stop(); open = false }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(label) },
        text = {
            Text(when {
                !available -> t("تشخیص آفلاین روی این دستگاه در دسترس نیست. متن را تایپ کنید.",
                    "On-device speech is unavailable. Type your message instead.")
                active != null -> t("در حال شنیدن… پس از صحبت مکث کنید.", "Listening… Pause when finished.")
                transcript != null && combined == null -> t("متن نامعتبر یا بیش از ۲۰۰۰ نویسه است. کوتاه‌تر بگویید.",
                    "Invalid or over 2,000 characters. Try a shorter phrase.")
                combined != null -> t("متن را پیش از بررسی ویرایش کنید.", "Edit the text before review.") + "\n" + combined
                status.isNotEmpty() -> status
                else -> t("تشخیص فارسی با میکروفون روی دستگاه انجام می‌شود. همراه صوت را ذخیره یا ارسال نمی‌کند.",
                    "English dictation uses the microphone on this device. Hamrah does not store or upload audio.")
            })
        },
        confirmButton = {
            if (combined != null) {
                TextButton(onClick = { insert(combined); close() }) { Text(t("درج در متن", "Insert text")) }
            } else if (available && active == null) {
                TextButton(onClick = { transcript = null; record() }) { Text(t("ضبط", "Record")) }
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(t("لغو", "Cancel")) } }
    )
}
