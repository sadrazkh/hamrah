package hamrah

import android.speech.RecognizerIntent
import hamrah.ui.dictationRequest
import hamrah.ui.withTranscript
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class VoiceInputTest {
    @Test fun requestsOfflineAndSelectsUiLanguage() {
        for ((fa, language) in listOf(true to "fa-IR", false to "en-US")) {
            val request = dictationRequest(fa)
            assertEquals(language, request.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE))
            assertTrue(request.getBooleanExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false))
            assertFalse(request.getBooleanExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true))
        }
    }

    @Test fun preserveExistingTextAndRejectTruncation() {
        assertEquals("فردا ساعت ۹", withTranscript("فردا", " ساعت ۹ "))
        assertEquals("Call Sara", withTranscript("", "Call Sara"))
        assertEquals("x".repeat(2000), withTranscript("", "x".repeat(2000)))
        assertNull(withTranscript("typed", "x".repeat(1995)))
        assertNull(withTranscript("typed", "  "))
        assertNull(withTranscript("typed", "25\u00000"))
    }
}
