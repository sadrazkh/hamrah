package hamrah

import android.os.Build
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import hamrah.assistant.spokenNumbers
import hamrah.assistant.suggest
import hamrah.speech.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Assume.assumeFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Speech to a reviewed record with the real engine and the model inside the installed app. The CI phone has no network.
 * Its build keeps the x86_64 library, so this does not prove the arm64 library of the release.
 */
@RunWith(AndroidJUnit4::class)
class SpeechPhoneTest {
    @Before fun phoneOnly() { assumeFalse(Build.FINGERPRINT == "robolectric") }

    /** Synthetic clips, 16 kHz mono, made with the CC0 Persian Piper voice "ganji". They arrive at the speed of speech. */
    private class Clip(name: String, private val end: CompletableDeferred<Unit>) : Microphone {
        private val samples = javaClass.getResourceAsStream("/$name.wav")!!.use { it.readBytes() }
            .let { ByteBuffer.wrap(it, 44, it.size - 44).slice().order(ByteOrder.LITTLE_ENDIAN).asShortBuffer() }
        private val start = SystemClock.uptimeMillis()
        override fun read(buffer: ShortArray, offset: Int, size: Int): Int {
            val due = (SystemClock.uptimeMillis() - start) * SAMPLE_RATE / 1000 - samples.position()
            val n = minOf(size.toLong(), due, samples.remaining().toLong()).toInt()
            samples.get(buffer, offset, n)
            if (!samples.hasRemaining()) end.complete(Unit)
            return n
        }
        override fun close() = Unit
    }

    @Test fun speechBecomesARecordWithoutANetwork() = runBlocking {
        val packs = SpeechPacks.of(InstrumentationRegistry.getInstrumentation().targetContext)
        val state = withTimeout(180_000) { packs.state.first { it is PackState.Installed || it is PackState.Missing } }
        assertTrue("$state", packs.builtIn)
        val place = packs.usable() ?: throw AssertionError("The engine does not run here. $state")
        suspend fun hear(name: String): String {
            val end = CompletableDeferred<Unit>()
            val partial = mutableListOf<String>()
            val text = withTimeout(120_000) { dictate(packs.engine, place, end, { Clip(name, end) }) { _, heard -> partial += heard } }
            assertTrue("No live text for $name in $partial", partial.any { it.isNotEmpty() })
            return spokenNumbers(text)
        }
        val now = ZonedDateTime.of(2026, 12, 30, 9, 0, 0, 0, ZoneId.of("Asia/Tehran"))
        val purchase = hear("speech-purchase")
        assertEquals("۲۵۰٬۰۰۰ تومان نان خریدم", purchase)
        suggest(purchase, now).let { assertEquals(true to 2_500_000L, it.expenseOpen to it.amount) }
        val meeting = hear("speech-meeting")
        assertEquals("فردا ساعت ۱۰:۳۰ جلسه دارم", meeting)
        suggest(meeting, now).let { assertEquals(listOf("2026-12-31", "10:30"), listOf(it.dueDate, it.dueTime)) }
        packs.engine.release()
    }
}
