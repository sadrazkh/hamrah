package hamrah

import hamrah.ui.account.GrantPreviewModel
import hamrah.ui.account.GrantPreviewModel.Status
import org.junit.Assert.*
import org.junit.Test

class GrantPreviewTest {
    private val paid = GrantPreviewModel.Outcome(Status.PAID, belongsToCurrentOwner = true, online = true)

    @Test fun activeExpiredAndRevokedDisplayStatesPreserveOrdinaryAffordances() {
        for (status in listOf(Status.PAID, Status.EXPIRED, Status.REVOKED)) {
            val view = GrantPreviewModel.show(paid.copy(status = status), true, true)
            assertEquals(status, view.status)
            assertTrue(view.showGuest)
            assertTrue(view.showRecords)
            assertTrue(view.showExport)
        }
    }

    @Test fun offlineStatusNeverRetainsEvenAPreviouslyPaidLabel() {
        val view = GrantPreviewModel.show(paid.copy(online = false), true, true)
        assertEquals(Status.OFFLINE_UNKNOWN, view.status)
        assertFalse(view.showPaidLabel)
        assertTrue(view.showGuest && view.showRecords && view.showExport)
    }

    @Test fun switchingOwnerDropsPriorStatusEvenWhileOffline() {
        for (online in listOf(true, false)) {
            val view = GrantPreviewModel.show(paid.copy(belongsToCurrentOwner = false, online = online), false, false)
            assertEquals(Status.UNAVAILABLE, view.status)
            assertFalse(view.showPaidLabel)
            assertTrue(view.showGuest)
            assertFalse(view.showRecords || view.showExport)
        }
        assertEquals(Status.UNAVAILABLE, GrantPreviewModel.show(null, false, false).status)
    }

    @Test fun meteredStatusCannotOverrideOrdinaryRecordOrExportDecision() {
        assertTrue(GrantPreviewModel.show(paid, false, false).showPaidLabel)
        assertFalse(GrantPreviewModel.show(paid, false, false).showRecords)
        assertFalse(GrantPreviewModel.show(paid, false, false).showExport)
        val returned = GrantPreviewModel.show(paid.copy(status = Status.REVOKED), true, false)
        assertTrue(returned.showRecords)
        assertFalse(returned.showExport)
    }
}
