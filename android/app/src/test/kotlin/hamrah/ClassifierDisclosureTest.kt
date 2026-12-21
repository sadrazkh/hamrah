package hamrah

import hamrah.preview.*
import org.junit.Assert.*
import org.junit.Test

class ClassifierDisclosureTest {
    private val typed = "Synthetic typed message"
    private val suggestion = "Synthetic suggested text"

    private fun disclosed(state: ClassifierDisclosure) =
        reduceClassifierDisclosure(state, ClassifierEvent.Disclose)

    private fun start(state: ClassifierDisclosure): ClassifierDisclosure {
        val shown = disclosed(state)
        return reduceClassifierDisclosure(shown, ClassifierEvent.ApprovePreview(shown.generation))
    }

    @Test fun requiresDisclosureAndSeparateInsertion() {
        val initial = ClassifierDisclosure(typed)
        assertSame(initial, reduceClassifierDisclosure(initial, ClassifierEvent.ApprovePreview(initial.generation)))
        val shown = disclosed(initial)
        assertTrue(shown.phase is ClassifierPhase.Disclosed)
        assertEquals(typed, shown.text)
        val waiting = reduceClassifierDisclosure(shown, ClassifierEvent.ApprovePreview(shown.generation))
        assertTrue(waiting.phase is ClassifierPhase.Waiting)
        assertSame(waiting, reduceClassifierDisclosure(waiting, ClassifierEvent.ApprovePreview(waiting.generation)))
        val preview = reduceClassifierDisclosure(waiting, ClassifierEvent.Suggested(waiting.generation, suggestion))
        assertEquals(ClassifierPhase.Preview(suggestion), preview.phase)
        assertEquals(typed, preview.text)
        val inserted = reduceClassifierDisclosure(preview, ClassifierEvent.UsePreview(preview.generation))
        assertEquals(suggestion, inserted.text)
        assertEquals(ClassifierPhase.Typing, inserted.phase)
        assertEquals("Corrected text", reduceClassifierDisclosure(inserted, ClassifierEvent.Edit("Corrected text")).text)
    }

    @Test fun editsCancelConsentAndLateResponsesCannotReplaceText() {
        val initial = ClassifierDisclosure(typed)
        val oldDisclosure = disclosed(initial)
        val edited = reduceClassifierDisclosure(oldDisclosure, ClassifierEvent.Edit("New text"))
        assertEquals(ClassifierPhase.Typing, edited.phase)
        assertSame(edited, reduceClassifierDisclosure(edited, ClassifierEvent.ApprovePreview(oldDisclosure.generation)))

        val waiting = start(initial)
        val corrected = reduceClassifierDisclosure(waiting, ClassifierEvent.Edit("New text"))
        val newDisclosure = disclosed(corrected)
        assertSame(newDisclosure, reduceClassifierDisclosure(
            newDisclosure, ClassifierEvent.ApprovePreview(oldDisclosure.generation),
        ))
        val newer = reduceClassifierDisclosure(
            newDisclosure, ClassifierEvent.ApprovePreview(newDisclosure.generation),
        )
        val stale = ClassifierEvent.Suggested(waiting.generation, suggestion)
        assertSame(newer, reduceClassifierDisclosure(newer, stale))
        assertEquals("New text", newer.text)
        val newPreview = reduceClassifierDisclosure(newer, ClassifierEvent.Suggested(newer.generation, suggestion))
        assertSame(newPreview, reduceClassifierDisclosure(newPreview, ClassifierEvent.UsePreview(waiting.generation)))
        assertSame(newPreview, reduceClassifierDisclosure(newPreview, ClassifierEvent.Reject(waiting.generation)))
    }

    @Test fun dismissTimeoutAndForegroundLossKeepTypedText() {
        val waiting = start(ClassifierDisclosure(typed))
        val late = ClassifierEvent.Suggested(waiting.generation, suggestion)
        val preview = reduceClassifierDisclosure(waiting, late)
        assertEquals(ClassifierDisclosure(typed, generation = waiting.generation),
            reduceClassifierDisclosure(preview, ClassifierEvent.Reject(preview.generation)))
        val timedOut = reduceClassifierDisclosure(waiting, ClassifierEvent.Timeout(waiting.generation))
        assertEquals(ClassifierPhase.Typing, timedOut.phase)
        assertEquals(typed, timedOut.text)
        assertSame(timedOut, reduceClassifierDisclosure(timedOut, late))
        assertSame(waiting, reduceClassifierDisclosure(waiting, ClassifierEvent.Timeout(waiting.generation + 1)))

        val background = reduceClassifierDisclosure(waiting, ClassifierEvent.Availability(true, true, false))
        assertEquals(ClassifierPhase.Typing, background.phase)
        assertSame(background, disclosed(background))
        assertSame(background, reduceClassifierDisclosure(background, late))
        val resumed = reduceClassifierDisclosure(background, ClassifierEvent.Availability(true, true, true))
        assertEquals(typed, resumed.text)
        assertEquals(ClassifierPhase.Typing, resumed.phase)
    }

    @Test fun typingWorksWhenOfflineOrUnsupportedAndPreviewCannotApproveRecords() {
        for (initial in listOf(ClassifierDisclosure(typed, online = false), ClassifierDisclosure(typed, supported = false))) {
            val edited = reduceClassifierDisclosure(initial, ClassifierEvent.Edit("Typed anyway"))
            assertEquals("Typed anyway", edited.text)
            assertSame(edited, disclosed(edited))
        }
        val waiting = start(ClassifierDisclosure(typed))
        val preview = reduceClassifierDisclosure(waiting, ClassifierEvent.Suggested(waiting.generation, suggestion))
        // ApprovePreview can only start a synthetic suggestion after fresh disclosure.
        assertSame(preview, reduceClassifierDisclosure(preview, ClassifierEvent.ApprovePreview(preview.generation)))
    }
}
