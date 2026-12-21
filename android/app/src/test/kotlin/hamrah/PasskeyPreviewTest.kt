package hamrah

import hamrah.ui.account.PasskeyPreviewModel
import hamrah.ui.account.PasskeyPreviewModel.Event
import hamrah.ui.account.PasskeyPreviewModel.Phase
import hamrah.ui.account.PasskeyPreviewModel.State
import org.junit.Assert.*
import org.junit.Test

class PasskeyPreviewTest {
    private val ready = State(capability = true, deviceAvailable = true, otherUsableMethods = 1)

    private fun State.send(event: Event) = PasskeyPreviewModel.reduce(this, event)

    @Test fun absentCapabilityAndUnavailableDeviceKeepFallbacks() {
        for (blocked in listOf(ready.copy(capability = false), ready.copy(deviceAvailable = false))) {
            assertFalse(blocked.canStart)
            assertTrue(blocked.usernameAvailable)
            assertTrue(blocked.localAvailable)
            assertEquals(blocked, blocked.send(Event.Start))
        }
        assertFalse(ready.copy(capability = false).canRemove)
    }

    @Test fun cancelledAndExpiredPromptsAllowOnlyExplicitNewStart() {
        for ((event, phase) in listOf(Event.Cancelled to Phase.CANCELLED, Event.Expired to Phase.EXPIRED)) {
            val prompting = ready.send(Event.Start)
            assertEquals(Phase.PROMPT, prompting.phase)
            assertFalse(prompting.canStart)
            assertEquals(prompting, prompting.send(Event.Start))
            val fallback = prompting.send(event)
            assertEquals(phase, fallback.phase)
            assertTrue(fallback.usernameAvailable)
            assertTrue(fallback.localAvailable)
            assertEquals(Phase.PROMPT, fallback.send(Event.Start).phase)
        }
    }

    @Test fun lostCompletionRequiresRecheckAndSeparateExplicitStart() {
        val lost = ready.send(Event.Start).send(Event.LostCompletion)
        assertEquals(Phase.CHECK_REQUIRED, lost.phase)
        assertFalse(lost.canStart)
        assertFalse(lost.canRemove)
        assertEquals(lost, lost.send(Event.Start))
        assertEquals(lost, lost.send(Event.Cancelled))
        val checked = lost.send(Event.CheckedReady)
        assertEquals(Phase.READY, checked.phase)
        assertEquals(Phase.PROMPT, checked.send(Event.Start).phase)
        assertEquals(Phase.COMPLETE, lost.send(Event.CheckedComplete).phase)
        assertFalse(lost.send(Event.CheckedComplete).canStart)
    }

    @Test fun removalRequiresAnotherUsableMethodAndIdleManagement() {
        assertTrue(ready.canRemove)
        for (count in listOf(null, 0, -1)) assertFalse(ready.copy(otherUsableMethods = count).canRemove)
        assertFalse(ready.send(Event.Start).canRemove)
        assertEquals(Phase.COMPLETE, ready.send(Event.Start).send(Event.Completed).phase)
    }
}
