package hamrah.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import hamrah.R

/** Detached state for a synthetic host that supplies the optional method's status. */
internal object PasskeyPreviewModel {
    enum class Phase { READY, PROMPT, CANCELLED, EXPIRED, CHECK_REQUIRED, COMPLETE }

    data class State(
        val capability: Boolean,
        val deviceAvailable: Boolean,
        val otherUsableMethods: Int?,
        val phase: Phase = Phase.READY,
    ) {
        val usernameAvailable get() = true
        val localAvailable get() = true
        private val idle get() = phase == Phase.READY || phase == Phase.CANCELLED || phase == Phase.EXPIRED
        val canStart get() = capability && deviceAvailable && idle
        val canRemove get() = capability && otherUsableMethods?.let { it > 0 } == true && idle
    }

    enum class Event { Start, Cancelled, Expired, LostCompletion, Completed, CheckedReady, CheckedComplete }

    fun reduce(state: State, event: Event): State {
        val next = when (event) {
            Event.Start -> Phase.PROMPT.takeIf { state.canStart }
            Event.Cancelled -> Phase.CANCELLED.takeIf { state.phase == Phase.PROMPT }
            Event.Expired -> Phase.EXPIRED.takeIf { state.phase == Phase.PROMPT }
            Event.LostCompletion -> Phase.CHECK_REQUIRED.takeIf { state.phase == Phase.PROMPT }
            Event.Completed -> Phase.COMPLETE.takeIf { state.phase == Phase.PROMPT }
            Event.CheckedReady -> Phase.READY.takeIf { state.phase == Phase.CHECK_REQUIRED }
            Event.CheckedComplete -> Phase.COMPLETE.takeIf { state.phase == Phase.CHECK_REQUIRED }
        }
        return next?.let { state.copy(phase = it) } ?: state
    }
}

@Composable
internal fun PasskeyPreview(
    state: PasskeyPreviewModel.State,
    onPreviewEvent: (PasskeyPreviewModel.Event) -> Unit,
    onUsernamePreview: () -> Unit,
    onLocalPreview: () -> Unit,
    onInspectPreview: () -> Unit,
    onRemovePreview: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.passkey_preview_title))
        val status = when (state.phase) {
            PasskeyPreviewModel.Phase.PROMPT -> R.string.passkey_preview_waiting
            PasskeyPreviewModel.Phase.CANCELLED -> R.string.passkey_preview_cancelled
            PasskeyPreviewModel.Phase.EXPIRED -> R.string.passkey_preview_expired
            PasskeyPreviewModel.Phase.CHECK_REQUIRED -> R.string.passkey_preview_unknown
            PasskeyPreviewModel.Phase.COMPLETE -> R.string.passkey_preview_complete
            PasskeyPreviewModel.Phase.READY -> when {
                !state.capability -> R.string.passkey_preview_unavailable
                !state.deviceAvailable -> R.string.passkey_preview_device
                else -> null
            }
        }
        if (status != null) Text(stringResource(status))

        if (state.capability) {
            Button(enabled = state.canStart, onClick = { onPreviewEvent(PasskeyPreviewModel.Event.Start) }) {
                Text(stringResource(R.string.passkey_preview_start))
            }
            if (state.phase == PasskeyPreviewModel.Phase.CHECK_REQUIRED) {
                TextButton(onClick = onInspectPreview) { Text(stringResource(R.string.passkey_preview_inspect)) }
            }
            TextButton(enabled = state.canRemove, onClick = onRemovePreview) {
                Text(stringResource(R.string.passkey_preview_remove))
            }
            if (state.otherUsableMethods?.let { it <= 0 } != false) {
                Text(stringResource(R.string.passkey_preview_keep))
            }
        }
        TextButton(onClick = onUsernamePreview) { Text(stringResource(R.string.passkey_preview_username)) }
        TextButton(onClick = onLocalPreview) { Text(stringResource(R.string.passkey_preview_local)) }
    }
}
