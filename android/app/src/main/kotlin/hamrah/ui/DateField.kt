package hamrah.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextDirection
import hamrah.planning.parseDay
import hamrah.planning.showDay

/** The stored form of what was typed: an ISO day, or the text itself while it is not a day yet. */
internal fun storedDay(text: String) = parseDay(text)?.toString() ?: text

/** The form to show for a stored value. Text that is not a day stays visible, so nothing typed is lost. */
internal fun shownDay(value: String, fa: Boolean) = parseDay(value)?.let { showDay(it, fa) } ?: value

internal fun dayHint(fa: Boolean) = if (fa) "۱۴۰۵/۱۰/۰۵" else "YYYY-MM-DD"

/**
 * Shows and accepts a day in the calendar of the interface, while the caller keeps the ISO value. Either calendar can
 * be typed. The typed form stays as it is until the value changes from outside.
 */
@Composable
internal fun DateField(
    value: String, fa: Boolean, enabled: Boolean = true, name: String = if (fa) "تاریخ" else "Date",
    modifier: Modifier = Modifier.fillMaxWidth(), change: (String) -> Unit,
) {
    var typed by remember(fa) { mutableStateOf(shownDay(value, fa)) }
    OutlinedTextField(
        value = if (storedDay(typed) == value) typed else shownDay(value, fa),
        onValueChange = { text ->
            if (text.length <= 10) {
                typed = text
                change(storedDay(text))
            }
        },
        modifier = modifier, enabled = enabled, singleLine = true,
        label = { Text(name + " · " + dayHint(fa)) },
        isError = value.isNotBlank() && parseDay(value) == null,
        textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr),
    )
}
