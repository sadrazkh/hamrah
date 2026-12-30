package hamrah.speech

import android.content.res.AssetManager
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.io.Closeable
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal const val SAMPLE_RATE = 16000
internal const val BLOCK = 5120

/** The four model files, in a folder on disk or, with [assets], inside the installed app. */
internal data class PackPlace(val path: String, val assets: AssetManager? = null)

internal interface SpeechModel : Closeable { fun stream(): SpeechStream }
internal interface SpeechStream : Closeable {
    /** Adds samples between -1 and 1 and returns the text heard so far. */
    fun accept(samples: FloatArray): String
    /** Ends the utterance and returns its final text. */
    fun finish(): String
}

/** Native engine. The class initializer loads the library, so construction can fail with a LinkageError. */
internal class SherpaModel(place: PackPlace) : SpeechModel {
    private val recognizer = place.path.let { dir ->
        OnlineRecognizer(assetManager = place.assets, config = OnlineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
            modelConfig = OnlineModelConfig(
                transducer = OnlineTransducerModelConfig(encoder = "$dir/encoder.int8.onnx",
                    decoder = "$dir/decoder.int8.onnx", joiner = "$dir/joiner.int8.onnx"),
                tokens = "$dir/tokens.txt", numThreads = 2),
            enableEndpoint = false, decodingMethod = "modified_beam_search", maxActivePaths = 4))
    }

    override fun stream() = object : SpeechStream {
        private val stream = recognizer.createStream()

        // People start to speak at once. Without a quiet moment in front, the model often misses the first word.
        init { stream.acceptWaveform(FloatArray(SAMPLE_RATE / 2), SAMPLE_RATE) }

        private fun decode(): String {
            while (recognizer.isReady(stream)) recognizer.decode(stream)
            return recognizer.getResult(stream).text.trim()
        }

        override fun accept(samples: FloatArray): String {
            stream.acceptWaveform(samples, SAMPLE_RATE)
            return decode()
        }

        override fun finish(): String {
            stream.acceptWaveform(FloatArray(SAMPLE_RATE / 2), SAMPLE_RATE)
            stream.inputFinished()
            return decode()
        }

        override fun close() = stream.release()
    }

    override fun close() = recognizer.release()
}

/** True for failures of the engine itself, including a missing or incompatible native library. */
internal fun engineFailure(e: Throwable) = e is LinkageError || e is OutOfMemoryError || e is IllegalArgumentException

/**
 * Owns the one loaded model. Every native call runs on [worker], one session at a time. The model stays loaded between
 * sessions until [release].
 */
internal class SpeechEngine(private val worker: CoroutineDispatcher, private val load: (PackPlace) -> SpeechModel = ::SherpaModel) {
    private val session = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + worker)
    private var model: SpeechModel? = null
    @Volatile private var retired = false

    suspend fun <T> use(place: PackPlace, block: suspend (SpeechStream) -> T): T = session.withLock {
        retired = false
        try {
            val stream = withContext(worker) { (model ?: load(place).also { model = it }).stream() }
            try { block(stream) } finally { withContext(NonCancellable + worker) { stream.close() } }
        } finally {
            if (retired) withContext(NonCancellable + worker) { unload() }
        }
    }

    suspend fun <T> work(block: () -> T): T = withContext(worker) { block() }

    /** Frees the model now, or as soon as the session in progress ends. */
    fun release() {
        retired = true
        scope.launch { if (session.tryLock()) try { unload() } finally { session.unlock() } }
    }

    private fun unload() {
        model?.close()
        model = null
    }
}
