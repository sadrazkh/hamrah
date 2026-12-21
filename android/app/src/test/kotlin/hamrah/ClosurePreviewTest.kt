package hamrah

import hamrah.ui.account.ClosurePreviewModel
import hamrah.ui.account.ClosurePreviewModel.Event
import hamrah.ui.account.ClosurePreviewModel.Phase
import hamrah.ui.account.ClosurePreviewModel.State
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class ClosurePreviewTest {
    private val now = Instant.parse("2026-03-10T12:00:00Z")
    private val deadline = now.plusSeconds(30 * 24 * 60 * 60L)

    private fun State.send(event: Event, at: Instant = now) = ClosurePreviewModel.reduce(this, event, at)

    private fun State.confirm() = send(Event.Saved(true)).send(Event.Matched(true)).send(Event.Confirmed(true))

    @Test fun newClosureRequiresAllThreeChoicesAndWaitsForOneResult() {
        val active = State(creationEnabled = true)
        val saved = active.send(Event.Saved(true))
        val matched = saved.send(Event.Matched(true))
        assertEquals(active, active.send(Event.Submit))
        assertEquals(saved, saved.send(Event.Submit))
        assertEquals(matched, matched.send(Event.Submit))
        val submitted = matched.send(Event.Confirmed(true)).send(Event.Submit)
        assertEquals(Phase.AWAITING_CLOSE, submitted.phase)
        assertEquals(submitted, submitted.send(Event.Submit))
        assertEquals(submitted, submitted.send(Event.Cancelled204))
    }

    @Test fun acceptedClosureStopsConnectedActionsAndRetainsThirtyDayWindow() {
        val closing = State(creationEnabled = true).confirm().send(Event.Submit).send(Event.Accepted202(deadline))
        assertEquals(Phase.CLOSING, closing.phase)
        assertFalse(closing.connectedAllowed)
        assertEquals(deadline, closing.cancelUntil)
        assertFalse(closing.canSubmit(now))
        val confirmed = closing.confirm()
        val deadline = requireNotNull(closing.cancelUntil)
        assertTrue(confirmed.canSubmit(deadline.minusNanos(1)))
        assertFalse(confirmed.canSubmit(deadline))
    }

    @Test fun disabledCreationStillPermitsPendingCancellationAndRequiresFreshLogin() {
        val disabled = State(creationEnabled = false).confirm()
        assertFalse(disabled.canSubmit(now))
        val pending = State(creationEnabled = false, phase = Phase.CLOSING, cancelUntil = now.plusSeconds(1))
        val cancelling = pending.confirm().send(Event.Submit)
        assertEquals(Phase.AWAITING_CANCEL, cancelling.phase)
        assertEquals(cancelling, cancelling.send(Event.Submit))
        val finished = cancelling.send(Event.Cancelled204)
        assertEquals(Phase.FRESH_LOGIN, finished.phase)
        assertNull(finished.cancelUntil)
        assertFalse(finished.connectedAllowed)
        assertFalse(finished.canSubmit(now))
    }

    @Test fun lostResponseFromEitherOperationDisablesRetryAndConnectedActions() {
        val closing = State(creationEnabled = true).confirm().send(Event.Submit)
        val cancelling = closing.send(Event.Accepted202(deadline)).confirm().send(Event.Submit)
        for (inFlight in listOf(closing, cancelling)) {
            val unknown = inFlight.send(Event.ResponseLost)
            assertEquals(Phase.UNKNOWN, unknown.phase)
            assertFalse(unknown.connectedAllowed)
            assertFalse(unknown.canSubmit(now))
            assertEquals(unknown, unknown.confirm().send(Event.Submit))
        }
    }

    @Test fun changingAProofClearsExplicitConfirmation() {
        val old = State(creationEnabled = true).confirm()
        val changed = old.send(Event.Matched(false)).send(Event.Matched(true))
        assertFalse(changed.confirmed)
        assertFalse(changed.canSubmit(now))
        assertTrue(changed.send(Event.Confirmed(true)).canSubmit(now))
    }
}
