package hamrah

import hamrah.ui.preview.VoicePackModel
import hamrah.ui.preview.VoicePackModel.Locale
import hamrah.ui.preview.VoicePackModel.Observation
import hamrah.ui.preview.VoicePackModel.State
import hamrah.ui.preview.VoicePackModel.Status
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoicePackPreviewTest {
    @Test fun observesSupportedMissingAndUnavailableStatesWithoutReplacingDraft() {
        val initial = State(Locale.PERSIAN, draft = "فردا خرید")
        for (status in listOf(Status.READY, Status.MISSING, Status.UNAVAILABLE)) {
            val state = initial.observe(Observation(initial.locale, initial.generation, status))
            assertEquals(status, state.status)
            assertEquals(initial.draft, state.draft)
            assertTrue(state.locale.rtl)
        }
    }

    @Test fun localeSwitchRejectsOldPackIncludingWhenReturningToThatLocale() {
        val initial = State(Locale.PERSIAN, draft = "draft")
        val old = Observation(Locale.PERSIAN, initial.generation, Status.READY)
        val english = initial.observe(old).select(Locale.ENGLISH)
        assertFalse(english.locale.rtl)
        assertEquals(Status.UNCHECKED, english.status)
        assertEquals(english, english.observe(old))
        val persian = english.select(Locale.PERSIAN)
        assertEquals(persian, persian.observe(old))
        assertEquals(initial.draft, persian.draft)
    }

    @Test fun cancellationRejectsLateObservationAndLeavesTypingInert() {
        val initial = State(Locale.ENGLISH, draft = "draft")
        val cancelled = initial.cancel()
        assertEquals(Status.CANCELLED, cancelled.status)
        assertEquals(cancelled, cancelled.observe(Observation(Locale.ENGLISH, initial.generation, Status.READY)))
        assertEquals(cancelled, cancelled.observe(Observation(Locale.ENGLISH, cancelled.generation, Status.READY)))
        assertEquals(initial.draft, cancelled.draft)
        assertEquals(VoicePackModel.Action.CONTINUE_TYPING, cancelled.fallback)
    }
}
