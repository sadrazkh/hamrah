package hamrah.speech

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield

internal const val LISTENING_LIMIT = 30_000L

/** Returns at once with the number of samples read, which can be zero. */
internal interface Microphone : Closeable { fun read(buffer: ShortArray, offset: Int, size: Int): Int }

/** The caller holds the microphone permission and is in the foreground. */
@SuppressLint("MissingPermission")
internal class PhoneMicrophone : Microphone {
    private val record: AudioRecord

    init {
        val channel = AudioFormat.CHANNEL_IN_MONO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, channel, encoding)
        if (minimum <= 0) throw IOException("Unsupported microphone format")
        record = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, channel, encoding,
                maxOf(minimum, SAMPLE_RATE * 2))
        } catch (e: IllegalArgumentException) {
            throw IOException("Unsupported microphone format", e)
        }
        try {
            if (record.state != AudioRecord.STATE_INITIALIZED) throw IOException("Microphone unavailable")
            record.startRecording()
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IOException("Microphone busy")
        } catch (e: Throwable) {
            record.release()
            throw e
        }
    }

    override fun read(buffer: ShortArray, offset: Int, size: Int) =
        record.read(buffer, offset, size, AudioRecord.READ_NON_BLOCKING)

    override fun close() = record.release()
}

internal enum class DictationStep { PREPARING, LISTENING, FINISHING }

/**
 * Records until [stop] completes or the limit passes, and returns the final text. Audio stays in memory and is cleared
 * after use. Cancelling the caller closes the microphone and discards everything heard.
 */
internal suspend fun dictate(engine: SpeechEngine, folder: File, stop: CompletableDeferred<Unit>,
                             microphone: () -> Microphone = ::PhoneMicrophone, limit: Long = LISTENING_LIMIT,
                             update: (DictationStep, String) -> Unit): String {
    update(DictationStep.PREPARING, "")
    return engine.use(folder) { stream ->
        coroutineScope {
            // Recording continues while a slow phone decodes. The time limit bounds this queue to about 2 MB.
            val blocks = Channel<FloatArray>(Channel.UNLIMITED)
            val recorded = AtomicBoolean()
            launch(Dispatchers.IO) {
                microphone().use { source ->
                    val buffer = ShortArray(BLOCK)
                    var filled = 0
                    fun send(count: Int) {
                        blocks.trySend(FloatArray(count) { buffer[it] / 32768f })
                        filled = 0
                    }
                    try {
                        withTimeoutOrNull(limit) {
                            while (!stop.isCompleted) {
                                val n = source.read(buffer, filled, BLOCK - filled)
                                if (n < 0) throw IOException("Microphone stopped")
                                filled += n
                                if (filled == BLOCK) send(BLOCK)
                                // Suspend either way, so that the limit and a cancellation always apply.
                                if (n == 0) delay(20) else yield()
                            }
                        }
                        recorded.set(true)
                        if (filled > 0) send(filled)
                    } finally { buffer.fill(0) }
                }
                blocks.close()
            }
            update(DictationStep.LISTENING, "")
            var text = ""
            for (block in blocks) {
                text = engine.work { stream.accept(block) }
                block.fill(0f)
                update(if (recorded.get()) DictationStep.FINISHING else DictationStep.LISTENING, text)
            }
            update(DictationStep.FINISHING, text)
            engine.work { stream.finish() }
        }
    }
}
