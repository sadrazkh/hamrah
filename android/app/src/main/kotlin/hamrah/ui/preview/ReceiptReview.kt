package hamrah.ui.preview

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.LayoutDirection
import hamrah.R

/** Review of synthetic fields. These events never create a product command. */
internal object ReceiptReviewModel {
    enum class Locale(val rtl: Boolean) { ENGLISH(false), PERSIAN(true) }
    enum class Field(val label: Int) {
        AMOUNT(R.string.receipt_review_amount),
        UNIT(R.string.receipt_review_unit),
        DATE(R.string.receipt_review_date),
        MERCHANT(R.string.receipt_review_merchant),
    }
    enum class Status { WAITING, REVIEW, CANCELLED, EXPIRED }
    data class Value(val text: String, val uncertain: Boolean)
    data class Confirmation(val generation: Long, val fields: Map<Field, Value>)

    sealed interface Event {
        val generation: Long
        data class Received(override val generation: Long, val fields: Map<Field, Value>) : Event
        data class Correct(override val generation: Long, val field: Field, val text: String) : Event
        data class Retry(override val generation: Long) : Event
        data class Expire(override val generation: Long) : Event
        data class Cancel(override val generation: Long) : Event
    }

    data class State(
        val locale: Locale,
        val siblings: List<String>,
        val generation: Long = 0,
        val status: Status = Status.WAITING,
        val fields: Map<Field, Value> = emptyMap(),
    ) {
        val canConfirm get() = status == Status.REVIEW && Field.entries.all { field ->
            fields[field]?.let { !it.uncertain && it.text.isNotBlank() } == true
        }

        fun confirmPreview(): Confirmation? =
            if (canConfirm) Confirmation(generation, fields.toMap()) else null

        fun apply(event: Event): State {
            if (event.generation != generation) return this
            return when (event) {
                is Event.Received -> if (status == Status.WAITING) copy(status = Status.REVIEW, fields = event.fields.toMap())
                    else this
                is Event.Correct -> if (status == Status.REVIEW) {
                    copy(fields = fields + (event.field to Value(event.text, event.text.isBlank())))
                } else this
                is Event.Retry -> reset(Status.WAITING)
                is Event.Expire -> reset(Status.EXPIRED)
                is Event.Cancel -> reset(Status.CANCELLED)
            }
        }

        private fun reset(next: Status) = copy(generation = generation + 1, status = next, fields = emptyMap())
    }
}

@Composable
internal fun ReceiptReview(
    state: ReceiptReviewModel.State,
    onEvent: (ReceiptReviewModel.Event) -> Unit,
    onPreview: (ReceiptReviewModel.Confirmation) -> Unit,
) {
    val direction = if (state.locale.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    val status = when (state.status) {
        ReceiptReviewModel.Status.WAITING -> R.string.receipt_review_waiting
        ReceiptReviewModel.Status.REVIEW -> R.string.receipt_review_review
        ReceiptReviewModel.Status.CANCELLED -> R.string.receipt_review_cancelled
        ReceiptReviewModel.Status.EXPIRED -> R.string.receipt_review_expired
    }
    var editing by remember(state.generation) { mutableStateOf<ReceiptReviewModel.Field?>(null) }
    var edit by remember(state.generation) { mutableStateOf("") }
    CompositionLocalProvider(LocalLayoutDirection provides direction) {
        Column {
            Text(stringResource(R.string.receipt_review_title))
            Text(stringResource(status))
            if (state.status == ReceiptReviewModel.Status.REVIEW) {
                for (field in ReceiptReviewModel.Field.entries) {
                    val value = state.fields[field]
                    if (editing == field) {
                        OutlinedTextField(
                            value = edit,
                            onValueChange = { edit = it },
                            label = { Text(stringResource(field.label)) },
                            singleLine = true,
                        )
                        TextButton(onClick = {
                            onEvent(ReceiptReviewModel.Event.Correct(state.generation, field, edit))
                            editing = null
                        }) { Text(stringResource(R.string.receipt_review_correct)) }
                    } else {
                        Text(stringResource(field.label))
                        Text(value?.text?.takeIf { it.isNotBlank() }
                            ?: stringResource(R.string.receipt_review_missing))
                        if (value?.uncertain != false) Text(stringResource(R.string.receipt_review_uncertain))
                        TextButton(
                            enabled = editing == null,
                            onClick = {
                                edit = value?.text.orEmpty()
                                editing = field
                            },
                        ) { Text(stringResource(R.string.receipt_review_edit)) }
                    }
                }
                TextButton(
                    enabled = state.canConfirm && editing == null,
                    onClick = { state.confirmPreview()?.let(onPreview) },
                ) { Text(stringResource(R.string.receipt_review_confirm)) }
            }
            TextButton(onClick = { onEvent(ReceiptReviewModel.Event.Retry(state.generation)) }) {
                Text(stringResource(R.string.receipt_review_retry))
            }
            TextButton(onClick = { onEvent(ReceiptReviewModel.Event.Cancel(state.generation)) }) {
                Text(stringResource(R.string.receipt_review_cancel))
            }
        }
    }
}
