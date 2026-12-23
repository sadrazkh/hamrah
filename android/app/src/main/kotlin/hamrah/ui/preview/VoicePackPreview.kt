package hamrah.ui.preview

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.LayoutDirection
import hamrah.R

/** Presentation-only model for synthetic pack observations. */
internal object VoicePackModel {
    enum class Locale(val rtl: Boolean) { ENGLISH(false), PERSIAN(true) }
    enum class Status { UNCHECKED, READY, MISSING, UNAVAILABLE, CANCELLED }
    enum class Action { CONTINUE_TYPING, CANCEL }

    data class Observation(val locale: Locale, val generation: Long, val status: Status)

    data class State(
        val locale: Locale,
        val draft: String,
        val generation: Long = 0,
        val status: Status = Status.UNCHECKED,
    ) {
        val fallback get() = Action.CONTINUE_TYPING

        fun select(next: Locale): State = if (next == locale) this
        else copy(locale = next, generation = generation + 1, status = Status.UNCHECKED)

        fun observe(observation: Observation): State {
            if (status == Status.CANCELLED || observation.locale != locale || observation.generation != generation) {
                return this
            }
            return when (observation.status) {
                Status.READY, Status.MISSING, Status.UNAVAILABLE -> copy(status = observation.status)
                Status.UNCHECKED, Status.CANCELLED -> this
            }
        }

        fun cancel(): State = copy(generation = generation + 1, status = Status.CANCELLED)
    }
}

@Composable
internal fun VoicePackPreview(state: VoicePackModel.State, onAction: (VoicePackModel.Action) -> Unit) {
    val label = when (state.status) {
        VoicePackModel.Status.UNCHECKED -> R.string.voice_pack_preview_unchecked
        VoicePackModel.Status.READY -> R.string.voice_pack_preview_ready
        VoicePackModel.Status.MISSING -> R.string.voice_pack_preview_missing
        VoicePackModel.Status.UNAVAILABLE -> R.string.voice_pack_preview_unavailable
        VoicePackModel.Status.CANCELLED -> R.string.voice_pack_preview_cancelled
    }
    val direction = if (state.locale.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    CompositionLocalProvider(LocalLayoutDirection provides direction) {
        Column {
            Text(stringResource(R.string.voice_pack_preview_title))
            Text(stringResource(label))
            TextButton(onClick = { onAction(state.fallback) }) {
                Text(stringResource(R.string.voice_pack_preview_type))
            }
            if (state.status != VoicePackModel.Status.CANCELLED) {
                TextButton(onClick = { onAction(VoicePackModel.Action.CANCEL) }) {
                    Text(stringResource(R.string.voice_pack_preview_cancel))
                }
            }
        }
    }
}
