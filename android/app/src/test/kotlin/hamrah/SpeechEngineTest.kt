package hamrah

import android.app.ActivityManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import hamrah.speech.*
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class SpeechEngineTest {
    @get:Rule val temp = TemporaryFolder()
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val memory = context.getSharedPreferences("speech-test", 0)
    @After fun stop() { scope.cancel(); memory.edit().clear().commit() }

    private class FakeModel : SpeechModel {
        val heard = mutableListOf<Float>()
        var open = 0
        var closed = false
        override fun stream(): SpeechStream {
            check(!closed)
            open++
            return object : SpeechStream {
                private var samples = 0
                override fun accept(samples: FloatArray): String {
                    check(!closed)
                    heard += samples.toList()
                    this.samples += samples.size
                    return "شنیده ${this.samples}"
                }
                override fun finish() = "پایان $samples"
                override fun close() { open-- }
            }
        }
        override fun close() { check(open == 0); closed = true }
    }

    private class FakeMicrophone(private val total: Int = Int.MAX_VALUE, private val fail: Boolean = false) : Microphone {
        var sent = 0
        @Volatile var closed = false
        override fun read(buffer: ShortArray, offset: Int, size: Int): Int {
            check(!closed)
            if (fail && sent > 0) return -3
            // A real microphone delivers small pieces.
            val n = minOf(size, 1000, total - sent)
            for (i in 0 until n) buffer[offset + i] = 16384
            sent += n
            return n
        }
        override fun close() { closed = true }
    }

    private val models = mutableListOf<FakeModel>()
    private fun engine() = SpeechEngine(Dispatchers.Default.limitedParallelism(1)) { FakeModel().also { models += it } }

    @Test fun dictationStreamsPartialTextAndStopsOnRequest() = runBlocking {
        val mic = FakeMicrophone(12_000)
        val end = CompletableDeferred<Unit>()
        val steps = mutableListOf<Pair<DictationStep, String>>()
        val text = withTimeout(10_000) {
            dictate(engine(), temp.root, end, { mic }) { step, heard ->
                steps += step to heard
                if (heard == "شنیده 10240") end.complete(Unit)
            }
        }
        assertEquals("پایان 12000", text)
        assertEquals(DictationStep.PREPARING to "", steps[0])
        assertEquals(DictationStep.LISTENING to "", steps[1])
        assertTrue(DictationStep.LISTENING to "شنیده 5120" in steps)
        assertEquals(DictationStep.FINISHING to "شنیده 12000", steps.last())
        assertTrue(mic.closed)
        assertTrue(models.single().heard.all { it == 0.5f })
        assertEquals(0, models.single().open)
    }

    @Test fun dictationEndsAtTheTimeLimit() = runBlocking {
        val mic = FakeMicrophone(3000)
        val text = withTimeout(10_000) { dictate(engine(), temp.root, CompletableDeferred(), { mic }, limit = 200) { _, _ -> } }
        assertEquals("پایان 3000", text)
        assertTrue(mic.closed)
    }

    @Test fun cancellationReleasesTheMicrophoneAndReturnsNothing() = runBlocking {
        val mic = FakeMicrophone()
        var result: String? = null
        val job = launch(Dispatchers.Default) {
            result = dictate(engine(), temp.root, CompletableDeferred(), { mic }) { _, _ -> }
        }
        while (mic.sent < 20_000) delay(5)
        withTimeout(5_000) { job.cancelAndJoin() }
        assertTrue(mic.closed)
        assertNull(result)
        assertEquals(0, models.single().open)
    }

    @Test fun microphoneFailureEndsTheSessionButKeepsTheModel() = runBlocking {
        val engine = engine()
        for (mic in listOf<() -> Microphone>({ FakeMicrophone(fail = true) }, { throw IOException("busy") })) {
            assertThrows(IOException::class.java) {
                runBlocking { withTimeout(5_000) { dictate(engine, temp.root, CompletableDeferred(), mic) { _, _ -> } } }
            }
            assertEquals(0, models.single().open)
        }
        assertFalse(models.single().closed)
    }

    @Test fun modelIsReusedUntilReleased() = runBlocking {
        val engine = engine()
        repeat(3) { engine.use(temp.root) { } }
        assertEquals(1, models.size)
        engine.release()
        withTimeout(5_000) { while (!models[0].closed) delay(5) }
        engine.use(temp.root) {
            assertEquals(2, models.size)
            // Memory pressure during a session waits for its end.
            engine.release()
            delay(50)
            assertFalse(models[1].closed)
        }
        withTimeout(5_000) { while (!models[1].closed) delay(5) }
    }

    @Test fun speedIsDecodingTimePerSecondOfSpeech() = runBlocking {
        val time = AtomicInteger()
        // Every call to the clock advances 80 ms. One block holds 320 ms.
        assertEquals(25, measure(engine(), temp.root, clock = { time.incrementAndGet() * 80_000_000L }))
        // A phone that needs longer than the whole budget still gets an answer.
        assertEquals(6250, measure(engine(), temp.root, clock = { time.incrementAndGet() * 1_000_000_000L * 20L }))
    }

    private fun packs(select: suspend (SpeechEngine, File) -> Int): Pair<SpeechPacks, SpeechEngine> {
        val engine = engine()
        val store = PackStore(File(temp.root, "speech"), packSpec(synthetic))
        val source = object : PackSource {
            override fun open(file: PackFile, offset: Long): PackStream {
                val bytes = synthetic.getValue(file.name)
                return PackStream(offset, ByteArrayInputStream(bytes, offset.toInt(), bytes.size)) { }
            }
            override fun cancel() = Unit
        }
        return SpeechPacks(store, source, memory, engine, scope, { metered -> PackError.METERED.takeIf { !metered } },
            selfTest = select) to engine
    }

    private fun SpeechPacks.settle(): PackState = runBlocking {
        withTimeout(10_000) { state.first { it != null && it !is PackState.Working }!! }
    }

    @Test fun installTestUseAndRemove() {
        var percent = 40
        val (packs, _) = packs { _, folder -> assertTrue(File(folder, "encoder.int8.onnx").exists()); percent }
        assertEquals(PackState.Missing(0), packs.settle())
        packs.download(metered = false)
        assertEquals(PackState.Missing(0, PackError.METERED), packs.settle())
        assertNull(packs.usable())
        packs.download(metered = true)
        assertEquals(PackState.Installed(Verdict.GOOD, 40), packs.settle())
        assertNotNull(packs.usable())
        percent = 160
        packs.retest()
        assertEquals(PackState.Installed(Verdict.SLOW, 160), packs.settle())
        // The result survives a restart.
        val (restarted, _) = packs { _, _ -> error("no second test") }
        assertEquals(PackState.Installed(Verdict.SLOW, 160), restarted.settle())
        restarted.remove()
        runBlocking { withTimeout(10_000) { restarted.state.first { it == PackState.Missing(0) } } }
        assertNull(restarted.usable())
    }

    @Test fun engineFailureKeepsTheAppRunning() {
        val (packs, _) = packs { _, _ -> throw UnsatisfiedLinkError("libsherpa-onnx-jni.so") }
        packs.settle()
        packs.import { ByteArrayInputStream(zipOf(synthetic.toList())) }
        assertEquals(PackState.Installed(Verdict.BROKEN, 0), packs.settle())
        assertNull(packs.usable())
    }

    @Test fun nativeCrashDuringTheTestIsRemembered() {
        val (packs, _) = packs { _, _ -> 40 }
        packs.settle()
        packs.import { ByteArrayInputStream(zipOf(synthetic.toList())) }
        packs.settle()
        // What a process leaves behind when it dies inside the engine.
        memory.edit().clear().putString("pack", "test-pack").putBoolean("testing", true).commit()
        val (restarted, _) = packs { _, _ -> 40 }
        assertEquals(PackState.Installed(Verdict.BROKEN, 0), restarted.settle())
        restarted.retest()
        assertEquals(PackState.Installed(Verdict.GOOD, 40), restarted.settle())
    }

    @Test fun cancelledWorkNeverSticks() {
        val (packs, _) = packs { _, _ -> delay(60_000); 1 }
        packs.settle()
        packs.import { ByteArrayInputStream(zipOf(synthetic.toList())) }
        runBlocking { withTimeout(10_000) { packs.state.first { it is PackState.Working && it.work == PackWork.TEST } } }
        packs.cancel()
        assertEquals(PackState.Installed(Verdict.UNTESTED, 0), packs.settle())
        packs.retest()
        packs.cancel()
        assertEquals(PackState.Installed(Verdict.UNTESTED, 0), packs.settle())
    }

    @Test fun unreadableFileIsReported() {
        val (packs, _) = packs { _, _ -> 1 }
        packs.settle()
        for (open in listOf({ throw SecurityException("revoked") }, { throw IOException("gone") }, { error("no stream") })) {
            packs.import(open)
            assertEquals(PackState.Missing(0, PackError.ARCHIVE), packs.settle())
        }
    }

    @Test fun missingNativeLibraryIsAnEngineFailure() {
        // This computer has no arm64 library, like a phone where loading fails. The second attempt fails in another way.
        val engine = SpeechEngine(Dispatchers.Default.limitedParallelism(1))
        repeat(2) {
            val error = assertThrows(LinkageError::class.java) { runBlocking { engine.use(temp.root) { } } }
            assertTrue(engineFailure(error))
        }
    }

    @Test fun offersThePackOnlyOnCapablePhones() {
        assertEquals(SpeechSupport.OK, speechSupport(true, false, 2_800_000_000))
        assertEquals(SpeechSupport.MEMORY, speechSupport(true, false, 1_900_000_000))
        assertEquals(SpeechSupport.MEMORY, speechSupport(true, true, 4_000_000_000))
        assertEquals(SpeechSupport.CPU, speechSupport(false, false, 8_000_000_000))
        // The simulated phone reports no arm64 processor.
        shadowOf(context.getSystemService(ActivityManager::class.java)).setIsLowRamDevice(false)
        assertEquals(SpeechSupport.CPU, speechSupport(context))
    }
}
