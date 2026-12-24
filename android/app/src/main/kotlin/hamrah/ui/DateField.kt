package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import hamrah.planning.parseDay
import hamrah.planning.showDay
import java.time.LocalDate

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

/** The usual days of a task. */
internal fun nextDays(today: LocalDate, fa: Boolean) = if (fa)
    listOf("امروز" to today, "فردا" to today.plusDays(1), "هفتهٔ بعد" to today.plusDays(7))
else listOf("Today" to today, "Tomorrow" to today.plusDays(1), "In a week" to today.plusDays(7))

/** The usual days of a completed purchase, income or payment. */
internal fun pastDays(today: LocalDate, fa: Boolean) = if (fa) listOf("امروز" to today, "دیروز" to today.minusDays(1))
else listOf("Today" to today, "Yesterday" to today.minusDays(1))

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DayShortcuts(value: String, days: List<Pair<String, LocalDate>>, fa: Boolean, enabled: Boolean, choose: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for ((name, day) in days) {
            FilterChip(value == day.toString(), { choose(day.toString()) }, { Text(name) }, enabled = enabled,
                modifier = Modifier.names(if (fa) "تاریخ" else "Date", name))
        }
    }
}
