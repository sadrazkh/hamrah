package hamrah.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import hamrah.R
import java.time.Instant

/** A detached preview. All proof and response events are injected by a synthetic host. */
internal object ClosurePreviewModel {
    enum class Phase { ACTIVE, AWAITING_CLOSE, CLOSING, AWAITING_CANCEL, UNKNOWN, FRESH_LOGIN }

    data class State(
        val creationEnabled: Boolean,
        val phase: Phase = Phase.ACTIVE,
        val cancelUntil: Instant? = null,
        val saved: Boolean = false,
        val matched: Boolean = false,
        val confirmed: Boolean = false,
    ) {
        val connectedAllowed get() = phase == Phase.ACTIVE

        fun canReview(now: Instant) = when (phase) {
            Phase.ACTIVE -> creationEnabled
            Phase.CLOSING -> cancelUntil?.let { now.isBefore(it) } == true
            else -> false
        }

        fun canSubmit(now: Instant) = canReview(now) && saved && matched && confirmed
    }

    sealed interface Event {
        data class Saved(val value: Boolean) : Event
        data class Matched(val value: Boolean) : Event
        data class Confirmed(val value: Boolean) : Event
        data object Submit : Event
        data class Accepted202(val cancelUntil: Instant) : Event
        data object Cancelled204 : Event
        data object ResponseLost : Event
    }

    fun reduce(state: State, event: Event, now: Instant): State = when (event) {
        is Event.Saved -> if (state.canReview(now)) state.copy(saved = event.value, confirmed = false) else state
        is Event.Matched -> if (state.canReview(now)) state.copy(matched = event.value, confirmed = false) else state
        is Event.Confirmed -> if (state.canReview(now) && state.saved && state.matched) {
            state.copy(confirmed = event.value)
        } else state
        Event.Submit -> if (state.canSubmit(now)) {
            val awaiting = if (state.phase == Phase.ACTIVE) Phase.AWAITING_CLOSE else Phase.AWAITING_CANCEL
            state.copy(phase = awaiting, saved = false, matched = false, confirmed = false)
        } else state
        is Event.Accepted202 -> if (state.phase == Phase.AWAITING_CLOSE) {
            state.copy(phase = Phase.CLOSING, cancelUntil = event.cancelUntil)
        } else state
        Event.Cancelled204 -> if (state.phase == Phase.AWAITING_CANCEL) {
            state.copy(phase = Phase.FRESH_LOGIN, cancelUntil = null)
        } else state
        Event.ResponseLost -> if (state.phase == Phase.AWAITING_CLOSE || state.phase == Phase.AWAITING_CANCEL) {
            state.copy(phase = Phase.UNKNOWN)
        } else state
    }
}

@Composable
internal fun ClosurePreview(
    state: ClosurePreviewModel.State,
    now: Instant,
    proofVerified: Boolean? = null,
    onPreviewEvent: (ClosurePreviewModel.Event) -> Unit,
) {
    val phase = state.phase
    val enabled = state.canReview(now)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.closure_preview_title))
        Text(stringResource(R.string.closure_preview_guest))
        Text(stringResource(R.string.closure_preview_window))
        val status = when (phase) {
            ClosurePreviewModel.Phase.ACTIVE -> if (enabled) null else R.string.closure_preview_disabled
            ClosurePreviewModel.Phase.AWAITING_CLOSE, ClosurePreviewModel.Phase.AWAITING_CANCEL ->
                R.string.closure_preview_waiting
            ClosurePreviewModel.Phase.CLOSING -> if (enabled) R.string.closure_preview_suspended else R.string.closure_preview_expired
            ClosurePreviewModel.Phase.UNKNOWN -> R.string.closure_preview_unknown
            ClosurePreviewModel.Phase.FRESH_LOGIN -> R.string.closure_preview_login
        }
        if (status != null) Text(stringResource(status))

        if (enabled) {
            PreviewChoice(R.string.closure_preview_saved, state.saved, true) {
                onPreviewEvent(ClosurePreviewModel.Event.Saved(it))
            }
            PreviewChoice(R.string.closure_preview_match, state.matched, proofVerified == null) {
                onPreviewEvent(ClosurePreviewModel.Event.Matched(it))
            }
            val cancelling = phase == ClosurePreviewModel.Phase.CLOSING
            PreviewChoice(
                if (cancelling) R.string.closure_preview_cancel_confirm else R.string.closure_preview_close_confirm,
                state.confirmed,
                state.saved && state.matched,
            ) { onPreviewEvent(ClosurePreviewModel.Event.Confirmed(it)) }
            Button(enabled = state.canSubmit(now) && proofVerified != false, onClick = { onPreviewEvent(ClosurePreviewModel.Event.Submit) }) {
                Text(stringResource(if (cancelling) R.string.closure_preview_cancel else R.string.closure_preview_close))
            }
        }
    }
}

@Composable
private fun PreviewChoice(label: Int, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.toggleable(checked, enabled = enabled, role = Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked, onCheckedChange = null, enabled = enabled)
        Text(stringResource(label))
    }
}
