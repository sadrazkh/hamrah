package hamrah

import hamrah.sync.runForegroundSync
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test

class ForegroundSyncTest {
    @Test fun reconnectRefreshesImmediatelyAndDuplicateSignalsAreIgnored() = runBlocking {
        val connectivity = Channel<Boolean>(Channel.UNLIMITED)
        val started = Channel<Int>(Channel.UNLIMITED)
        var calls = 0
        val offline = CompletableDeferred<Unit>()
        val loop = launch {
            runForegroundSync(connectivity.receiveAsFlow(), { offline.complete(Unit) }, {
                started.send(++calls)
                true
            }, { awaitCancellation() })
        }
        withTimeout(3_000) {
            connectivity.send(true)
            assertEquals(1, started.receive())
            connectivity.send(true)
            connectivity.send(false)
            offline.await()
            assertEquals(1, calls)
            connectivity.send(true)
            assertEquals(2, started.receive())
            loop.cancel()
            loop.join()
        }
    }

    @Test fun repeatedFailureBacksOffAndSuccessResetsTheInterval() = runBlocking {
        val connectivity = Channel<Boolean>(Channel.UNLIMITED)
        val waits = mutableListOf<Long>()
        val complete = CompletableDeferred<Unit>()
        val loop = launch {
            runForegroundSync(connectivity.receiveAsFlow(), {}, { waits.size == 6 }, { ms ->
                waits.add(ms)
                if (waits.size == 8) {
                    complete.complete(Unit)
                    awaitCancellation()
                }
            })
        }
        connectivity.send(true)
        withTimeout(3_000) { complete.await() }
        loop.cancel()
        loop.join()
        assertTrue(waits.first() in 10_000L..12_000L)
        assertTrue(waits[5] in 300_000L..302_000L)
        assertTrue(waits[6] in 60_000L..62_000L)
        assertTrue(waits.last() in 10_000L..12_000L)
    }
}
