package hamrah.speech

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.SharedPreferences
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Process
import java.io.File
import java.io.InputStream
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

internal enum class SpeechSupport { OK, CPU, MEMORY }

/** Phones sold with 3 GB report between 2.6 and 2.9 GB after the kernel takes its share. */
internal fun speechSupport(arm64: Boolean, lowRam: Boolean, memory: Long) = when {
    !arm64 -> SpeechSupport.CPU
    lowRam || memory < 2_500_000_000L -> SpeechSupport.MEMORY
    else -> SpeechSupport.OK
}

internal fun speechSupport(context: Context): SpeechSupport {
    val manager = context.getSystemService(ActivityManager::class.java)
    val memory = ActivityManager.MemoryInfo().also(manager::getMemoryInfo).totalMem
    return speechSupport("arm64-v8a" in Build.SUPPORTED_64_BIT_ABIS && Process.is64Bit(), manager.isLowRamDevice, memory)
}

internal enum class Verdict { UNTESTED, GOOD, SLOW, BROKEN }
internal enum class PackWork { DOWNLOAD, IMPORT, TEST }

internal sealed interface PackState {
    data class Missing(val saved: Long, val error: PackError? = null) : PackState
    data class Working(val work: PackWork, val done: Long) : PackState
    /** [percent] is decoding time relative to the length of the speech. */
    data class Installed(val verdict: Verdict, val percent: Int) : PackState
}

/** Above this the text cannot keep up with a speaker on this phone. */
internal const val SLOW_PERCENT = 80

/** Feeds quiet noise, which costs the same encoder time as speech, and measures only the decoding. */
internal suspend fun measure(engine: SpeechEngine, folder: File, seconds: Int = 6, clock: () -> Long = System::nanoTime): Int =
    engine.use(folder) { stream ->
        val random = Random(1)
        fun block() = FloatArray(BLOCK) { random.nextFloat() * 0.04f - 0.02f }
        // The first blocks also pay for one-time allocations.
        repeat(2) { engine.work { stream.accept(block()) } }
        var spent = 0L
        var samples = 0L
        while (samples < seconds * SAMPLE_RATE && spent < 20_000_000_000L) {
            val block = block()
            spent += engine.work { val start = clock(); stream.accept(block); clock() - start }
            samples += BLOCK
        }
        (spent * SAMPLE_RATE / samples / 10_000_000L).toInt().coerceAtLeast(1)
    }

/** One pack for the whole process. A download continues while the dialog is closed, but not after the process ends. */
internal class SpeechPacks(
    private val store: PackStore, private val source: PackSource, private val memory: SharedPreferences,
    val engine: SpeechEngine, private val scope: CoroutineScope, private val blocked: (Boolean) -> PackError?,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val selfTest: suspend (SpeechEngine, File) -> Int = { e, folder -> measure(e, folder) },
) {
    val size = store.spec.size
    val host = store.spec.host
    private val current = MutableStateFlow<PackState?>(null)
    /** Null until the disk was read. */
    val state: StateFlow<PackState?> = current
    private var job: Job? = null

    init { run { } }

    /** The installed files, only if the self-test showed that they work here. */
    fun usable(): File? = (current.value as? PackState.Installed)
        ?.takeIf { it.verdict == Verdict.GOOD || it.verdict == Verdict.SLOW }?.let { store.folder }

    fun download(metered: Boolean) {
        val saved = (current.value as? PackState.Missing)?.saved ?: return
        run(PackState.Working(PackWork.DOWNLOAD, saved)) {
            fetchPack(store, source, { blocked(metered) }) { current.value = PackState.Working(PackWork.DOWNLOAD, it) }
            test()
        }
    }

    fun import(open: () -> InputStream) {
        if (current.value !is PackState.Missing) return
        run(PackState.Working(PackWork.IMPORT, 0)) {
            val context = currentCoroutineContext()
            try {
                open().use { input ->
                    store.import(input) {
                        context.ensureActive()
                        current.value = PackState.Working(PackWork.IMPORT, it)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: PackException) {
                throw e
            } catch (e: Exception) {
                // The file provider failed or withdrew access.
                throw PackException(PackError.ARCHIVE, e)
            }
            test()
        }
    }

    fun retest() = run(PackState.Working(PackWork.TEST, size)) { test() }

    fun remove() {
        engine.release()
        run {
            store.remove()
            memory.edit().clear().commit()
        }
    }

    /** The engine failed after an earlier success. The next recording uses the Android recognizer. */
    fun broken() = run { save(Verdict.BROKEN, 0) }

    /** Keeps the received bytes. */
    fun cancel() {
        job?.cancel()
        source.cancel()
    }

    private fun run(first: PackState.Working? = null, action: suspend () -> Unit) {
        if (current.value is PackState.Working) return
        if (first != null) current.value = first
        val previous = job
        var error: PackError? = null
        val started = scope.launch(io) {
            previous?.join()
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: PackException) {
                error = e.reason
            } catch (_: Exception) {
                error = PackError.STORAGE
            }
        }
        // Also runs if the job was cancelled before it started, so the state cannot stay at Working.
        started.invokeOnCompletion { current.value = read(error) }
        job = started
    }

    private fun read(error: PackError?): PackState {
        if (store.folder == null) return PackState.Missing(store.saved, error)
        val verdict = when {
            memory.getString("pack", null) != store.spec.id -> Verdict.UNTESTED
            // The process died inside the native engine during the test.
            memory.getBoolean("testing", false) -> Verdict.BROKEN
            else -> runCatching { Verdict.valueOf(memory.getString("verdict", "")!!) }.getOrDefault(Verdict.UNTESTED)
        }
        return PackState.Installed(verdict, memory.getInt("percent", 0))
    }

    private suspend fun test() {
        val folder = store.folder ?: return
        current.value = PackState.Working(PackWork.TEST, size)
        // A native crash cannot be caught. This mark survives it, so the next start does not try again by itself.
        memory.edit().clear().putString("pack", store.spec.id).putBoolean("testing", true).commit()
        try {
            val percent = selfTest(engine, folder)
            save(if (percent > SLOW_PERCENT) Verdict.SLOW else Verdict.GOOD, percent)
        } catch (e: CancellationException) {
            memory.edit().clear().commit()
            throw e
        } catch (e: Throwable) {
            if (!engineFailure(e) && e !is RuntimeException) throw e
            save(Verdict.BROKEN, 0)
        }
    }

    private fun save(verdict: Verdict, percent: Int) {
        memory.edit().clear().putString("pack", store.spec.id).putString("verdict", verdict.name)
            .putInt("percent", percent).commit()
    }

    companion object {
        @Volatile private var shared: SpeechPacks? = null

        fun of(context: Context): SpeechPacks = shared ?: synchronized(this) {
            shared ?: create(context.applicationContext).also { shared = it }
        }

        private fun create(app: Context): SpeechPacks {
            val engine = SpeechEngine(Dispatchers.Default.limitedParallelism(1))
            app.registerComponentCallbacks(object : ComponentCallbacks2 {
                // Includes TRIM_MEMORY_UI_HIDDEN, which arrives when the app leaves the screen. Android 14 and later only
                // send that one and the background levels.
                @Suppress("DEPRECATION")
                override fun onTrimMemory(level: Int) {
                    if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) engine.release()
                }
                override fun onLowMemory() = engine.release()
                override fun onConfigurationChanged(newConfig: Configuration) = Unit
            })
            val store = PackStore(File(app.noBackupFilesDir, "speech"), NavaNano)
            return SpeechPacks(store, HttpPackSource(NavaNano), app.getSharedPreferences("speech", 0), engine,
                CoroutineScope(SupervisorJob() + Dispatchers.Default), { metered -> networkBlock(app, metered) })
        }
    }
}

/** What the voice dialog needs from the phone. Tests replace it. */
internal class SpeechAccess(
    val support: (Context) -> SpeechSupport = { speechSupport(it) },
    val packs: (Context) -> SpeechPacks = { SpeechPacks.of(it) },
    val microphone: () -> Microphone = ::PhoneMicrophone,
)

internal fun networkBlock(context: Context, metered: Boolean): PackError? {
    val manager = context.getSystemService(ConnectivityManager::class.java)
    val network = manager.getNetworkCapabilities(manager.activeNetwork) ?: return PackError.NETWORK
    if (!network.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return PackError.NETWORK
    return PackError.METERED.takeIf { !metered && !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) }
}
