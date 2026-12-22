package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import hamrah.composition.AccountModel
import hamrah.preview.*
import hamrah.sync.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

@Composable
internal fun ModelSuggestion(vm: AccountModel, session: CloudState, fa: Boolean, enabled: Boolean,
                             text: String, replace: (String) -> Unit) {
    if (!enabled || !validSuggestionInput(text)) return
    fun t(p: String, e: String) = if (fa) p else e
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val active = remember { AtomicBoolean(false) }
    var state by remember { mutableStateOf(ClassifierDisclosure(text)) }
    var provider by remember { mutableStateOf("") }
    var failed by remember { mutableStateOf(false) }
    var job by remember { mutableStateOf<Job?>(null) }
    fun dispatch(event: ClassifierEvent) { state = reduceClassifierDisclosure(state, event) }
    fun cancel() {
        job?.cancel()
        job = null
        provider = ""
        dispatch(ClassifierEvent.Reject(state.generation))
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) active.set(true)
            if (event == Lifecycle.Event.ON_PAUSE) { active.set(false); cancel() }
        }
        lifecycle.addObserver(observer)
        onDispose { active.set(false); lifecycle.removeObserver(observer); cancel() }
    }
    fun request(send: Boolean) {
        if (job?.isActive == true || !active.get()) return
        val generation = state.generation
        val authority = provider
        if (send) {
            if (state.phase != ClassifierPhase.Disclosed) return
            dispatch(ClassifierEvent.ApprovePreview(generation))
            provider = ""
        } else if (!state.canDisclose) return
        failed = false
        job = scope.launch {
            try {
                if (!send) {
                    provider = vm.inspectAssistant { modelProvider(session) }
                    dispatch(ClassifierEvent.Disclose)
                } else {
                    val current = coroutineContext[Job]!!
                    val suggestion = vm.inspectAssistant {
                        modelSuggestion(session, authority, text, fa) { active.get() && current.isActive }
                    }
                    dispatch(ClassifierEvent.Suggested(generation, suggestion))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
                dispatch(ClassifierEvent.Reject(generation))
            }
        }
    }
    when (val phase = state.phase) {
        ClassifierPhase.Typing -> TextButton(onClick = { request(false) }) {
            Text(t("بررسی با مدل خارجی", "Review with external model"))
        }
        ClassifierPhase.Disclosed -> {
            Text(t("فقط همین پیام به سرویس زیر ارسال می‌شود. ممکن است متن را نگه دارد. اطلاعات حساس نفرستید.",
                "Only this message goes to the provider below. It may retain your text. Avoid sensitive data."))
            Text(provider)
            Button(onClick = { request(true) }) { Text(t("فقط همین بار ارسال شود", "Send this time only")) }
        }
        ClassifierPhase.Waiting -> LinearProgressIndicator()
        is ClassifierPhase.Preview -> {
            Text(t("جایگزینی متن چیزی ثبت نمی‌کند.", "Replacing text does not save anything."))
            phase.suggestion.lines().forEachIndexed { index, line -> Text("${index + 1}. $line") }
            Button(onClick = {
                if (active.get() && state.phase == phase) {
                    dispatch(ClassifierEvent.UsePreview(state.generation))
                    replace(state.text)
                }
            }) { Text(t("جایگزینی متن", "Replace text")) }
        }
    }
    if (state.phase != ClassifierPhase.Typing)
        TextButton(onClick = { cancel() }) { Text(t("انصراف", "Cancel")) }
    if (failed) Text(t("مدل در دسترس نیست یا متن مبهم است. متن را ویرایش کنید.",
        "Model unavailable or unclear input. Edit the command."))
}
