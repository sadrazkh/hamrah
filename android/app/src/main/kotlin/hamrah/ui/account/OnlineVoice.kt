package hamrah.ui.account

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import hamrah.composition.AccountModel
import hamrah.sync.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import kotlinx.coroutines.*
import org.json.JSONObject

internal fun wave(pcm: ByteArray): ByteArray {
    require(pcm.size in 2..160000 && pcm.size % 2 == 0)
    return ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN)
        .put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVEfmt ".toByteArray()).putInt(16)
        .putShort(1).putShort(1).putInt(16000).putInt(32000).putShort(2).putShort(16)
        .put("data".toByteArray()).putInt(pcm.size).put(pcm).array()
}

@Composable
internal fun OnlineVoice(vm: AccountModel, state: CloudState, fa: Boolean, enabled: Boolean,
                         original: String, insert: (String) -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var provider by remember { mutableStateOf("") }
    var clip by remember { mutableStateOf<ByteArray?>(null) }
    var result by remember { mutableStateOf("") }
    var recording by remember { mutableStateOf<Job?>(null) }
    var error by remember { mutableStateOf(false) }
    var generation by remember { mutableIntStateOf(0) }
    fun reset() {
        generation++
        recording?.cancel()
        recording = null
        clip = null
        result = ""
        provider = ""
        error = false
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) reset()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); reset() }
    }
    val microphone = Manifest.permission.RECORD_AUDIO
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { error = !it }
    fun record() {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            permission.launch(microphone)
            return
        }
        val id = generation
        error = false
        recording = scope.launch {
            try {
                clip = withTimeout(6500) {
                    withContext(Dispatchers.IO) {
                        val channel = AudioFormat.CHANNEL_IN_MONO
                        val encoding = AudioFormat.ENCODING_PCM_16BIT
                        val min = AudioRecord.getMinBufferSize(16000, channel, encoding)
                        check(min > 0)
                        val mic = AudioRecord(MediaRecorder.AudioSource.MIC, 16000, channel, encoding, maxOf(16000, min))
                        try {
                            mic.startRecording()
                            val pcm = ByteArray(160000)
                            var n = 0
                            while (n < pcm.size) {
                                delay(40)
                                val read = mic.read(pcm, n, pcm.size - n, AudioRecord.READ_NON_BLOCKING)
                                check(read >= 0)
                                n += read
                            }
                            wave(pcm)
                        } finally { mic.release() }
                    }
                }
            } catch (e: Exception) {
                if (id == generation) error = true
            } finally { if (id == generation) recording = null }
        }
    }

    fun request() {
        val id = generation
        val audio = clip
        val target = provider
        clip = null
        error = false
        var reply = ""
        vm.run(onSuccess = {
            if (id == generation) {
                if (audio == null) provider = reply else result = reply
                error = reply.isBlank()
            }
        }) {
            this.run {
                requireScope(state)
                val body = audio?.let {
                    JSONObject().put("provider", target).put("allowExternalProcessing", true)
                        .put("locale", if (fa) "fa-IR" else "en").put("format", "wav")
                        .put("audio", Base64.getEncoder().encodeToString(it))
                }
                reply = api("assistant/transcribe", body).getString(if (audio == null) "provider" else "text")
                this.state()
            }
        }
    }

    if (error) Text(t("گفتار یا میکروفون در دسترس نیست.", "Speech or microphone unavailable."))
    if (provider.isEmpty()) {
        TextButton(enabled = enabled, onClick = { request() }) { Text(t("گفتار آنلاین", "Online dictation")) }
    } else {
        Text(t("ضبط ۵ ثانیه‌ای. با تأیید شما صوت به این سرویس خارجی می‌رود و ممکن است آنجا بماند.",
            "Five-second recording. With approval this provider receives audio and may retain it.") + " " + provider)
        when {
            result.isNotEmpty() -> {
                Text(result)
                val combined = (original + " " + result).trim()
                TextButton(enabled = enabled && combined.length <= 4000, onClick = { insert(combined); reset() }) {
                    Text(t("درج برای ویرایش", "Insert for editing"))
                }
            }
            recording != null -> Text(t("در حال ضبط…", "Recording…"))
            clip != null -> TextButton(enabled = enabled, onClick = { request() }) {
                Text(t("ارسال همین ضبط برای تبدیل", "Send this recording for transcription"))
            }
            else -> TextButton(enabled = enabled, onClick = { record() }) { Text(t("شروع ضبط", "Record")) }
        }
        TextButton(onClick = { reset() }) {
            Text(if (vm.busy) t("بستن پنجره، ارسال ادامه می‌یابد", "Close while upload continues") else t("بستن", "Close"))
        }
    }
}
