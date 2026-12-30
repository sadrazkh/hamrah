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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import hamrah.assistant.spokenNumbers
import hamrah.speech.*
import kotlinx.coroutines.*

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

private val phone = SpeechAccess()

@Composable
internal fun VoiceInput(fa: Boolean, existing: String, enabled: Boolean, access: SpeechAccess = phone, insert: (String) -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    var open by remember(fa, enabled) { mutableStateOf(false) }
    val label = t("گفتار به متن", "Voice input")
    TextButton(onClick = { open = true }, enabled = enabled) { Text(label) }
    if (!open) return

    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // The pack only understands Persian. English keeps the Android recognizer.
    val support = remember(context) { if (fa) access.support(context) else null }
    val packs = remember(support) { if (support == SpeechSupport.OK) access.packs(context) else null }
    val pack = packs?.state?.collectAsState()?.value
    val verdict = (pack as? PackState.Installed)?.verdict
    val offline = verdict == Verdict.GOOD || verdict == Verdict.SLOW
    val onDevice = remember(context) {
        Build.VERSION.SDK_INT >= 31 && runCatching {
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        }.getOrDefault(false)
    }
    // Phones usually have such a service without Persian. Recording with it would only end in an error, so it is the
    // last resort for a phone that cannot run the pack.
    val system = onDevice && (packs == null || verdict == Verdict.BROKEN)
    val available = offline || system
    val failed = if (offline) "گفتاری تشخیص داده نشد. نزدیک‌تر به گوشی صحبت کنید یا تایپ کنید."
        else t("گفتار تشخیص داده نشد. بستهٔ زبان آفلاین را بررسی کنید یا تایپ کنید.",
        "Speech unavailable. Check your offline language pack or type instead.")
    val denied = t("دسترسی میکروفون داده نشد. می‌توانید تایپ کنید.",
        "Microphone permission denied. You can still type.")
    val microphone = Manifest.permission.RECORD_AUDIO
    var active by remember { mutableStateOf<SpeechRecognizer?>(null) }
    var transcript by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    var dictation by remember { mutableStateOf<Job?>(null) }
    var step by remember { mutableStateOf(DictationStep.PREPARING) }
    var heard by remember { mutableStateOf("") }
    var end by remember { mutableStateOf<CompletableDeferred<Unit>?>(null) }
    var setup by remember { mutableStateOf<Boolean?>(null) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        status = if (allowed) t("برای شروع، ضبط را بزنید.", "Tap Record to start.") else denied
    }
    fun stop() {
        dictation?.cancel()
        dictation = null
        heard = ""
        val session = active ?: return
        active = null
        runCatching { session.cancel() }
        runCatching { session.destroy() }
    }
    DisposableEffect(lifecycle, packs) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) {
                stop()
                transcript = null
            }
            if (event == Lifecycle.Event.ON_STOP) packs?.engine?.release()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); stop() }
    }
    LaunchedEffect(active) {
        val session = active ?: return@LaunchedEffect
        delay(30000)
        if (session === active) { stop(); status = failed }
    }
    fun recordOffline(packs: SpeechPacks, place: PackPlace) {
        val finish = CompletableDeferred<Unit>()
        end = finish
        step = DictationStep.PREPARING
        lateinit var job: Job
        job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val text = dictate(packs.engine, place, finish, access.microphone) { now, partial ->
                    step = if (finish.isCompleted) DictationStep.FINISHING else now
                    heard = partial
                }
                if (text.isBlank()) status = failed else transcript = spokenNumbers(text)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                if (engineFailure(e)) {
                    packs.broken(e)
                    status = "موتور آفلاین روی این گوشی اجرا نشد. می‌توانید تایپ کنید."
                } else if (e is Exception) {
                    status = if (e is SecurityException) denied
                        else "میکروفون در دسترس نیست. برنامه‌ای را که از آن استفاده می‌کند ببندید."
                } else throw e
            } finally {
                // A cancelled session must not touch the one that replaced it.
                if (dictation === job) { dictation = null; heard = "" }
            }
        }
        dictation = job
        job.start()
    }
    fun record() {
        val place = if (offline) packs?.usable() else null
        if (active != null || dictation != null || place == null && !system ||
            !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        if (context.checkSelfPermission(microphone) != PackageManager.PERMISSION_GRANTED) {
            permission.launch(microphone)
            return
        }
        status = ""
        if (packs != null && place != null) return recordOffline(packs, place)
        if (Build.VERSION.SDK_INT < 31) return
        try {
            val session = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            active = session
            session.setRecognitionListener(object : RecognitionListener {
                override fun onResults(results: Bundle?) {
                    if (session !== active) return
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    stop()
                    if (text.isNullOrBlank()) status = failed else transcript = if (fa) spokenNumbers(text) else text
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
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Text(when {
                    dictation != null -> when (step) {
                        DictationStep.PREPARING -> "در حال آماده‌سازی…"
                        DictationStep.LISTENING -> "در حال شنیدن… در پایان «تمام شد» را بزنید. حداکثر ۳۰ ثانیه."
                        DictationStep.FINISHING -> "در حال تبدیل بخش پایانی…"
                    } + if (heard.isEmpty()) "" else "\n" + heard
                    active != null -> t("در حال شنیدن… پس از صحبت مکث کنید.", "Listening… Pause when finished.")
                    transcript != null && combined == null -> t("متن نامعتبر یا بیش از ۲۰۰۰ نویسه است. کوتاه‌تر بگویید.",
                        "Invalid or over 2,000 characters. Try a shorter phrase.")
                    combined != null -> t("متن را پیش از بررسی ویرایش کنید.", "Edit the text before review.") + "\n" + combined
                    status.isNotEmpty() -> status
                    offline -> "گفتار فارسی فقط روی همین گوشی و بدون اینترنت به متن تبدیل می‌شود. " +
                        "همراه صوت را ذخیره یا ارسال نمی‌کند."
                    packs != null && (pack == null || (pack as? PackState.Working)?.work == PackWork.TEST) -> "یک لحظه صبر کنید…"
                    !available && pack is PackState.Installed -> "گفتار فارسی الان در دسترس نیست. متن را تایپ کنید."
                    !available && packs != null -> "برای تبدیل گفتار فارسی، بستهٔ آفلاین را نصب کنید یا متن را تایپ کنید."
                    !available -> t("تشخیص آفلاین روی این دستگاه در دسترس نیست. متن را تایپ کنید.",
                        "On-device speech is unavailable. Type your message instead.")
                    else -> t("تشخیص فارسی با میکروفون روی دستگاه انجام می‌شود. همراه صوت را ذخیره یا ارسال نمی‌کند.",
                        "English dictation uses the microphone on this device. Hamrah does not store or upload audio.")
                })
                if (active == null && dictation == null && combined == null) {
                    support?.let(::unsupportedSpeech)?.let { Text(it, color = Muted) }
                    if (packs != null) SpeechPackPanel(packs, pack, setup ?: !available) { setup = true }
                }
            }
        },
        confirmButton = {
            if (combined != null) {
                TextButton(onClick = { insert(combined); close() }) { Text(t("درج در متن", "Insert text")) }
            } else if (dictation != null) {
                if (step == DictationStep.LISTENING) {
                    TextButton(onClick = { end?.complete(Unit); step = DictationStep.FINISHING }) { Text("تمام شد") }
                }
            } else if (available && active == null && pack !is PackState.Working) {
                TextButton(onClick = { transcript = null; record() }) { Text(t("ضبط", "Record")) }
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(t("لغو", "Cancel")) } }
    )
}
