package hamrah

import hamrah.sync.HintCoalescer
import hamrah.sync.HintCoalescer.Cursor
import hamrah.sync.HintCoalescer.Hint
import hamrah.sync.HintCoalescer.Scope
import org.junit.Assert.*
import org.junit.Test

class HintCoalescerTest {
    private val firstScope = Scope(1, "account-a", "work-a")
    private val secondScope = Scope(2, "account-b", "work-a")
    private val start = Cursor("epoch-a", 81)

    private fun hint(value: String, epoch: String = "epoch-a", workspace: String = "work-a") =
        Hint(workspace, epoch, value)

    @Test fun coalescesDuplicateAndOlderHintsAndPullsFromDurableCursor() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        for (revision in listOf("84", "83", "84")) model.hint(firstScope, hint(revision))
        val first = model.takePull()!!
        assertEquals(start, first.from)
        assertNull(model.takePull())
        model.complete(first, Cursor("epoch-a", 84))
        assertNull(model.takePull())
    }

    @Test fun coalescesInFlightSignalsIntoOneFollowupOnlyWhenRequired() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        model.hint(firstScope, hint("84"))
        val first = model.takePull()!!
        for (revision in listOf("86", "85", "86")) model.hint(firstScope, hint(revision))
        assertNull(model.takePull())
        model.complete(first, Cursor("epoch-a", 84))
        val followup = model.takePull()!!
        assertEquals(Cursor("epoch-a", 84), followup.from)
        model.hint(firstScope, hint("88"))
        model.complete(followup, Cursor("epoch-a", 88))
        assertNull(model.takePull())
    }

    @Test fun ignoresDifferentWorkspacesAndLateEventsAcrossLogoutAndAccountSwitch() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        model.hint(firstScope, hint("84", workspace = "other-workspace"))
        assertNull(model.takePull())
        model.reconnect(firstScope)
        val oldPull = model.takePull()!!
        model.unbind()
        model.reconnect(firstScope)
        assertNull(model.takePull())
        model.bind(secondScope, Cursor("epoch-b", 41))
        model.complete(oldPull, Cursor("epoch-a", 94))
        model.hint(firstScope, hint("99"))
        assertNull(model.takePull())
        model.reconnect(secondScope)
        assertEquals(Cursor("epoch-b", 41), model.takePull()!!.from)
    }

    @Test fun changedEpochIsOnlyASignalAndDurableReplacementComesFromThePull() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        model.hint(firstScope, hint("1", epoch = "epoch-b"))
        val pull = model.takePull()!!
        assertEquals(start, pull.from)
        model.complete(pull, Cursor("epoch-b", 1))
        assertNull(model.takePull())
        model.hint(firstScope, hint("2", epoch = "epoch-b"))
        assertEquals(Cursor("epoch-b", 1), model.takePull()!!.from)
    }

    @Test fun reconnectDuringPullRequestsOneFollowupEvenWithoutAHint() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        model.reconnect(firstScope)
        val first = model.takePull()!!
        repeat(3) { model.reconnect(firstScope) }
        assertNull(model.takePull())
        model.complete(first, start)
        val followup = model.takePull()!!
        assertEquals(start, followup.from)
        model.complete(first, Cursor("epoch-a", 900))
        assertNull(model.takePull())
        model.complete(followup, start)
        assertNull(model.takePull())
    }

    @Test fun failedOrRegressingPullCannotAdvanceTheDurableCursor() {
        val model = HintCoalescer()
        model.bind(firstScope, start)
        model.reconnect(firstScope)
        model.complete(model.takePull()!!, null)
        assertNull(model.takePull())
        model.reconnect(firstScope)
        model.complete(model.takePull()!!, Cursor("epoch-a", 80))
        model.reconnect(firstScope)
        assertEquals(start, model.takePull()!!.from)
    }

    @Test fun revisionsAreExactAboveTheJavascriptIntegerLimit() {
        val model = HintCoalescer()
        val durable = Cursor("epoch-a", 9007199254740992)
        model.bind(firstScope, durable)
        for (invalid in listOf("9007199254740992", "09007199254740993", "9223372036854775808", "-1", "3e20")) {
            model.hint(firstScope, hint(invalid))
        }
        assertNull(model.takePull())
        model.hint(firstScope, hint("9007199254740993"))
        val pull = model.takePull()!!
        assertEquals(durable, pull.from)
        model.complete(pull, Cursor("epoch-a", 9007199254740993))
        assertNull(model.takePull())
    }
}
