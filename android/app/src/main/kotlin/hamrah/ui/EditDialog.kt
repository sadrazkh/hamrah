package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import hamrah.R

/**
 * A form for a saved record. [edits] holds what was typed and [saved] the same fields of the record. While they differ,
 * a tap outside does nothing and Back only asks, so typed text is discarded only by its own button.
 */
@Composable
internal fun EditDialog(
    title: String, edits: Any, saved: Any, fa: Boolean, problem: Int, enabled: Boolean, close: () -> Unit,
    back: (() -> Unit)? = null, confirm: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit,
) {
    val changed = edits != saved
    var leaving by remember(edits) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (back != null) back() else if (changed) leaving = true else if (enabled) close() },
        properties = DialogProperties(dismissOnClickOutside = !changed && back == null),
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                content()
                if (problem != 0) Text(stringResource(problem), Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    color = MaterialTheme.colorScheme.error)
                if (leaving) Text(if (fa) "تغییرها ذخیره نشده‌اند. برای دور ریختن آن‌ها دکمهٔ زیر را بزنید."
                    else "These changes are not saved. Use the button below to discard them.",
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
        },
        confirmButton = confirm,
        dismissButton = {
            TextButton(onClick = { if (back != null) back() else if (changed && !leaving) leaving = true else close() },
                enabled = enabled) {
                Text(when {
                    back != null -> stringResource(R.string.back)
                    leaving -> if (fa) "دور ریختن تغییرها" else "Discard changes"
                    else -> stringResource(R.string.cancel)
                })
            }
        }
    )
}

/** One line, one label and one 48 dp target, instead of a small box beside a text that does nothing. */
@Composable
internal fun CheckRow(checked: Boolean, text: String, enabled: Boolean = true, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox, change),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Checkbox(checked, null, enabled = enabled)
        Text(text)
    }
}

/** Failures that belong to the open form. A success closes it and shows on the page below. */
internal fun formProblem(notice: Int) =
    notice.takeIf { it == R.string.failed || it == R.string.item_changed || it == R.string.outdated } ?: 0
