package hamrah.sync

/**
 * In-memory pull scheduling for one active subscription.
 * The caller serializes access and supplies cursors only after durable application.
 */
internal class HintCoalescer {
    data class Scope(val generation: Long, val account: String, val workspace: String)
    data class Cursor(val epoch: String, val revision: Long)
    data class Hint(val workspace: String, val epoch: String, val latestRevision: String)

    // Identity distinguishes callbacks even when retries pull the same cursor.
    class Pull internal constructor(val scope: Scope, val from: Cursor)

    private data class Active(val scope: Scope, var cursor: Cursor) {
        var inFlight: Pull? = null
        var forced = false
        var latestHint: Long? = null

        fun clearSignals() {
            forced = false
            latestHint = null
        }
    }

    private var active: Active? = null
    private var lastGeneration = -1L
    private val decimal = Regex("0|[1-9][0-9]{0,18}")

    fun bind(scope: Scope, durable: Cursor) {
        if (scope.generation <= lastGeneration) return
        require(scope.account.isNotBlank() && scope.workspace.isNotBlank() && validCursor(durable))
        lastGeneration = scope.generation
        active = Active(scope, durable)
    }

    fun unbind() {
        active = null
    }

    fun reconnect(scope: Scope) {
        val state = active ?: return
        if (state.scope == scope) state.forced = true
    }

    fun hint(scope: Scope, hint: Hint) {
        val state = active ?: return
        if (state.scope != scope || hint.workspace != state.scope.workspace || hint.epoch.isBlank()) return
        if (!decimal.matches(hint.latestRevision)) return
        val latest = hint.latestRevision.toLongOrNull() ?: return
        if (hint.epoch != state.cursor.epoch) {
            state.forced = true
        } else if (latest > state.cursor.revision) {
            state.latestHint = maxOf(state.latestHint ?: 0, latest)
        }
    }

    fun takePull(): Pull? {
        val state = active ?: return null
        if (state.inFlight != null || !state.forced && state.latestHint == null) return null
        val pull = Pull(state.scope, state.cursor)
        state.inFlight = pull
        state.clearSignals()
        return pull
    }

    /**
     * A failed pull can complete with null. This permits later signals without advancing the cursor.
     * The caller owns retry and commit. Ignore superseded callbacks and invalid cursor regressions.
     */
    fun complete(pull: Pull, durable: Cursor?) {
        val state = active ?: return
        if (state.inFlight !== pull) return
        state.inFlight = null
        if (durable == null || !validCursor(durable)) return

        val previous = state.cursor
        if (durable.epoch == previous.epoch && durable.revision < previous.revision) return
        state.cursor = durable
        if (durable.epoch != previous.epoch || durable.revision >= (state.latestHint ?: 0)) {
            state.latestHint = null
        }
    }

    private fun validCursor(cursor: Cursor): Boolean = cursor.epoch.isNotBlank() && cursor.revision >= 0
}
