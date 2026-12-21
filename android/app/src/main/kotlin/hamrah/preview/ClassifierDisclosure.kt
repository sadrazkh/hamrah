package hamrah.preview

internal sealed interface ClassifierPhase {
    data object Typing : ClassifierPhase
    data object Disclosed : ClassifierPhase
    data object Waiting : ClassifierPhase
    data class Preview(val suggestion: String) : ClassifierPhase
}

internal data class ClassifierDisclosure(
    val text: String,
    val supported: Boolean = true,
    val online: Boolean = true,
    val foreground: Boolean = true,
    val generation: Long = 0,
    val phase: ClassifierPhase = ClassifierPhase.Typing,
) {
    val canDisclose: Boolean
        get() = supported && online && foreground && text.isNotBlank() && phase == ClassifierPhase.Typing
}

internal sealed interface ClassifierEvent {
    data class Edit(val text: String) : ClassifierEvent
    data class Availability(val supported: Boolean, val online: Boolean, val foreground: Boolean) : ClassifierEvent
    data object Disclose : ClassifierEvent
    data class ApprovePreview(val generation: Long) : ClassifierEvent
    data class Suggested(val generation: Long, val text: String) : ClassifierEvent
    data class Timeout(val generation: Long) : ClassifierEvent
    data class Reject(val generation: Long) : ClassifierEvent
    data class UsePreview(val generation: Long) : ClassifierEvent
}

internal fun reduceClassifierDisclosure(
    state: ClassifierDisclosure,
    event: ClassifierEvent,
): ClassifierDisclosure = when (event) {
    is ClassifierEvent.Edit -> if (event.text == state.text) state
        else state.copy(text = event.text, phase = ClassifierPhase.Typing)
    is ClassifierEvent.Availability -> state.copy(
        supported = event.supported,
        online = event.online,
        foreground = event.foreground,
        phase = if (event.supported && event.online && event.foreground) state.phase else ClassifierPhase.Typing,
    )
    ClassifierEvent.Disclose -> if (state.canDisclose) {
        state.copy(generation = state.generation + 1, phase = ClassifierPhase.Disclosed)
    } else state
    is ClassifierEvent.ApprovePreview -> if (state.phase == ClassifierPhase.Disclosed &&
        state.generation == event.generation
    ) {
        state.copy(phase = ClassifierPhase.Waiting)
    } else state
    is ClassifierEvent.Suggested -> if (state.phase == ClassifierPhase.Waiting &&
        state.generation == event.generation && event.text.isNotBlank()
    ) {
        state.copy(phase = ClassifierPhase.Preview(event.text))
    } else state
    is ClassifierEvent.Timeout -> if (state.phase == ClassifierPhase.Waiting &&
        state.generation == event.generation
    ) {
        state.copy(phase = ClassifierPhase.Typing)
    } else state
    is ClassifierEvent.Reject -> if (state.generation == event.generation)
        state.copy(phase = ClassifierPhase.Typing) else state
    is ClassifierEvent.UsePreview -> {
        val preview = state.phase as? ClassifierPhase.Preview
        if (preview == null || state.generation != event.generation) state else state.copy(text = preview.suggestion, phase = ClassifierPhase.Typing)
    }
}
