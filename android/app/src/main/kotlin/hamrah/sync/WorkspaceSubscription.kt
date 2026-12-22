package hamrah.sync

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.random.Random

internal fun CloudState.acceptsHints(expected: CloudState) =
    ownerId != null && workspaceId != null && closureSessionId != null &&
        origin == expected.origin && ownerId == expected.ownerId && workspaceId == expected.workspaceId &&
        closureSessionId == expected.closureSessionId && !hasQueue && !pending && review.isEmpty() &&
        finance.review == null && finance.epoch.isNotBlank()

internal suspend fun CloudClient.authorizeHints(expected: CloudState): HintAccess? = inspect {
    if (!signedIn || !state().acceptsHints(expected)) return@inspect null
    if (api("capabilities").opt("liveEnabled") != true) return@inspect null
    // A capabilities check can rotate the bearer. Use only the same locked session afterwards.
    val auth = root.getJSONObject("session")
    if (auth.str("channel") != "android" || auth.str("sessionId") != expected.closureSessionId) return@inspect null
    HintAccess(origin, workspace, auth.getString("accessToken"))
}

private fun CloudState.cursor() = HintCoalescer.Cursor(finance.epoch, revision)

// Caller serializes event delivery and pull completion on the account screen's main dispatcher.
internal suspend fun runWorkspaceHints(
    expected: CloudState,
    current: () -> CloudState?,
    authorize: suspend () -> HintAccess?,
    refresh: suspend () -> Boolean,
    open: (HintAccess) -> Flow<WorkspaceSignal> = WorkspaceSocket::open,
    wait: suspend (Long) -> Unit = { delay(it + Random.nextLong(2_001)) }
) {
    fun bound() = current()?.takeIf { it.acceptsHints(expected) }
    val coalescer = HintCoalescer()
    var generation = 0L
    var retry = 5_000L
    while (currentCoroutineContext().isActive && bound() != null) {
        try {
            val access = authorize() ?: return
            val session = bound() ?: return
            if (session.origin != access.origin || session.workspaceId != access.workspace) return
            val scope = HintCoalescer.Scope(++generation, requireNotNull(session.ownerId), access.workspace)
            coalescer.bind(scope, session.cursor())
            coroutineScope {
                var worker: Job? = null
                open(access).collect { event ->
                    if (bound() == null) return@collect
                    when (event) {
                        WorkspaceSignal.Connected -> coalescer.reconnect(scope)
                        is WorkspaceSignal.Changed -> coalescer.hint(scope, event.hint)
                    }
                    if (worker?.isActive != true) worker = launch {
                        while (isActive && bound() != null) {
                            val pull = coalescer.takePull() ?: break
                            val durable = if (refresh()) bound()?.cursor() else null
                            coalescer.complete(pull, durable)
                            if (durable == null) break
                        }
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Optional transport failures must not stop ordinary foreground or manual refresh.
        } finally {
            coalescer.unbind()
        }
        if (bound() == null) return
        wait(retry)
        retry = (retry * 2).coerceAtMost(60_000L)
    }
}
