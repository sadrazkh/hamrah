package hamrah.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import hamrah.R

/** Display-only mapping of synthetic, already evaluated grant and ordinary access outcomes. */
internal object GrantPreviewModel {
    enum class Status { PAID, EXPIRED, REVOKED, OFFLINE_UNKNOWN, UNAVAILABLE }

    data class Outcome(val status: Status, val belongsToCurrentOwner: Boolean, val online: Boolean)

    data class View(val status: Status, val showRecords: Boolean, val showExport: Boolean) {
        val showGuest get() = true
        val showPaidLabel get() = status == Status.PAID
    }

    fun show(outcome: Outcome?, recordsAvailable: Boolean, exportAvailable: Boolean): View {
        val status = when {
            outcome == null || !outcome.belongsToCurrentOwner -> Status.UNAVAILABLE
            !outcome.online -> Status.OFFLINE_UNKNOWN
            else -> outcome.status
        }
        return View(status, recordsAvailable, exportAvailable)
    }
}

@Composable
internal fun GrantPreview(
    view: GrantPreviewModel.View,
    onGuestPreview: () -> Unit,
    onRecordsPreview: () -> Unit,
    onExportPreview: () -> Unit,
) {
    val label = when (view.status) {
        GrantPreviewModel.Status.PAID -> R.string.grant_preview_paid
        GrantPreviewModel.Status.EXPIRED -> R.string.grant_preview_expired
        GrantPreviewModel.Status.REVOKED -> R.string.grant_preview_revoked
        GrantPreviewModel.Status.OFFLINE_UNKNOWN -> R.string.grant_preview_offline
        GrantPreviewModel.Status.UNAVAILABLE -> R.string.grant_preview_unavailable
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.grant_preview_title))
        Text(stringResource(label))
        TextButton(onClick = onGuestPreview) { Text(stringResource(R.string.grant_preview_guest)) }
        if (view.showRecords) {
            TextButton(onClick = onRecordsPreview) { Text(stringResource(R.string.grant_preview_records)) }
        }
        if (view.showExport) {
            TextButton(onClick = onExportPreview) { Text(stringResource(R.string.grant_preview_export)) }
        }
    }
}
