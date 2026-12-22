package hamrah

import hamrah.sync.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class WorkspaceSubscriptionTest {
    private val workspace = UUID.randomUUID().toString()
    private val epoch = UUID.randomUUID().toString()
    private val origin = "https://example.invalid"
    private val state = CloudState(origin = origin, ownerId = "owner", workspaceId = workspace, revision = 81,
        finance = CloudFinanceState(epoch = epoch), closureSessionId = "session")
    private val access = HintAccess(origin, workspace, "synthetic")
    private fun signal(revision: String) = WorkspaceSignal.Changed(HintCoalescer.Hint(workspace, epoch, revision))

    @Test fun headerOnlyAndStrictSubscriptionFrames() {
        val request = access.request()
        assertTrue(request.url.isHttps)
        assertEquals("$origin/hubs/v1/changes?workspaceId=$workspace", request.url.toString())
        assertEquals("Bearer synthetic", request.header("Authorization"))
        for (invalid in listOf("http://example.invalid", "https://a@b", "$origin/path", "$origin?x=1")) {
            assertTrue(runCatching { HintAccess(invalid, workspace, "test").request() }.isFailure)
        }
        val frames = HubFrames(workspace)
        val frame = """{"type":1,"target":"WorkspaceChanged","arguments":[{"workspaceId":"$workspace","epoch":"$epoch","latestRevision":"84"}]}""" + '\u001e'
        assertTrue(runCatching { frames.parse(frame) }.isFailure)
        assertEquals(listOf(WorkspaceSignal.Connected, signal("84")), frames.parse("{}\u001e" + HEARTBEAT + frame))
        for (invalid in listOf(frame.replace(workspace, "foreign"), frame.replace("84", "084"),
            frame.replace("\"84\"", "84"), frame.dropLast(1), frame.replace("WorkspaceChanged", "other"))) {
            assertTrue(runCatching { frames.parse(invalid) }.isFailure)
        }
    }

    @Test fun coalescesDuringPullAndDiscardsOldLogin() = runBlocking {
        var current = state
        val events = Channel<WorkspaceSignal>(Channel.UNLIMITED)
        val started = Channel<Long>(Channel.UNLIMITED)
        val finish = Channel<Long>()
        val committed = CompletableDeferred<Unit>()
        val loop = launch {
            runWorkspaceHints(state, { current }, { access }, {
                started.send(current.revision)
                current = current.copy(revision = finish.receive())
                if (current.revision == 84L) committed.complete(Unit)
                true
            }, { events.receiveAsFlow() })
        }
        withTimeout(3_000) {
            events.send(WorkspaceSignal.Connected)
            assertEquals(81L, started.receive())
            for (revision in listOf("84", "83", "84", "82")) events.send(signal(revision))
            yield()
            finish.send(82L)
            assertEquals(82L, started.receive())
            finish.send(84L)
            committed.await()
            current = current.copy(closureSessionId = "new-login")
            events.send(signal("85"))
            events.close()
            loop.join()
            assertTrue(started.tryReceive().isFailure)
        }
    }

    @Test fun disconnectAndNetworkLossKeepFallbackAndCancelSocket() = runBlocking {
        val online = Channel<Boolean>(Channel.UNLIMITED)
        val subscribed = CompletableDeferred<Unit>()
        val closed = CompletableDeferred<Unit>()
        val polling = Channel<Unit>(Channel.UNLIMITED)
        val loop = launch {
            runForegroundSync(online.receiveAsFlow(), {}, { polling.send(Unit); true },
                wait = { awaitCancellation() }, subscribe = {
                    runWorkspaceHints(state, { state }, { access }, { true }, {
                        flow {
                            subscribed.complete(Unit)
                            try { awaitCancellation() } finally { closed.complete(Unit) }
                        }
                    })
                })
        }
        withTimeout(3_000) {
            online.send(true)
            subscribed.await()
            polling.receive()
            online.send(false)
            closed.await()
            online.send(true)
            polling.receive()
            loop.cancelAndJoin()
        }
    }

    @Test fun failedTransportReauthorizesAndDisabledCapabilityStopsWithoutPull() = runBlocking {
        var attempts = 0
        var opened = 0
        runWorkspaceHints(state, { state }, { if (++attempts == 1) access else null },
            { error("No authorized handshake") }, { opened++; flow { throw CloudError("network") } }, {})
        assertEquals(2, attempts)
        assertEquals(1, opened)
        assertFalse(state.copy(hasQueue = true).acceptsHints(state))
        assertFalse(state.copy(origin = "https://other.invalid").acceptsHints(state))
        assertFalse(state.copy(ownerId = null).acceptsHints(state))
    }
}
